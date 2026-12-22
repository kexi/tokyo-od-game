#include <metal_command_buffer>

// Layout matches the C++ records in GpuDriven.cpp. Views are sizeof(CullView) (304 bytes) apart, a
// multiple of 16, so the same addresses are valid as both constant and device inputs on Apple GPUs.
struct CullView {
    Globals g;
    uint4 config; // pass mask, static count, batch count, instance stride
    float4 origin;
};
struct MeshRange {
    float4 center, extent, cell;
    uint4 draw; // first vertex, first index, index count, pass mask
};
struct InstanceBatch {
    MeshRange mesh;
    uint4 instances;
};
struct CommandStream {
    command_buffer icb;
};
struct DrawStats {
    uint location, visible, triangles, instances;
};

bool outside(float3 delta,float3 extent,float3 plane,float offset=0) {
    return dot(delta,plane)+dot(extent,abs(plane))<offset;
}

bool intersects(constant CullView& view,float3 point,float3 extent) {
    constant Globals& g=view.g;
    if(view.config.x==2){
        const float3 d=point-g.shadowCenter.xyz;
        const float span=g.lightRight.w;
        const float3 ax=g.lightRight.xyz,ay=g.lightUp.xyz;
        return abs(dot(d,ax))<=span+dot(extent,abs(ax))&&
               abs(dot(d,ay))<=span+dot(extent,abs(ay))&&
               abs(dot(d,g.sun.xyz)-37.2)<=310.+dot(extent,abs(g.sun.xyz));
    }
    const float3 d=point-g.eye.xyz;
    const float3 z=g.forward.xyz,x=g.right.xyz*g.right.w,y=g.up.xyz*g.forward.w;
    return !(outside(d,extent,z,.082)||outside(d,extent,z+x)||outside(d,extent,z-x)||
             outside(d,extent,z+y)||outside(d,extent,z-y));
}
kernel void cullCity(constant CullView* views [[buffer(1)]],
                     device const MeshRange* meshes [[buffer(2)]],
                     device uint* counts [[buffer(11)]],
                     uint2 tid [[thread_position_in_grid]]) {
    constant CullView& view=views[tid.y];
    const uint pass=view.config.x;
    if(pass==0||tid.x>=view.config.y)return;
    const uint at=tid.y*(view.config.y+view.config.z)+tid.x;
    counts[at]=0;
    const MeshRange mesh=meshes[tid.x];
    if(pass!=2){
        const float2 anchor=pass==8?view.origin.zw:view.origin.xy;
        const float limit=(pass==8?220.f:pass==4?min(230.f,mesh.cell.w):mesh.cell.w)+mesh.cell.z;
        const float2 delta=mesh.cell.xy-anchor;
        if(dot(delta,delta)>limit*limit)return;
    }
    counts[at]=uint(intersects(view,mesh.center.xyz,mesh.extent.xyz));
}

// One SIMD group per instanced model. Prefix sums preserve order across lanes
// and compact only visible objects into a range reserved for this view + model.
kernel void cullInstances(constant CullView* views [[buffer(1)]],
                          device const InstanceBatch* batches [[buffer(5)]],
                          device uint* counts [[buffer(11)]],
                          device const Instance* objects [[buffer(7)]],
                          device Instance* output [[buffer(8)]],
                          uint2 group [[threadgroup_position_in_grid]],
                          uint lane [[thread_index_in_simdgroup]],
                          uint width [[threads_per_simdgroup]]) {
    constant CullView& view=views[group.y];
    if(view.config.x==0||group.x>=view.config.z)return;
    const InstanceBatch batch=batches[group.x];
    const uint first=batch.instances.x;
    uint visible=0;
    if((batch.mesh.draw.w&view.config.x)!=0){
        for(uint i=0;i<batch.instances.y;i+=width){
            const uint source=batch.instances.z+i+lane;
            uint keep=0;
            if(i+lane<batch.instances.y){
                const float4x4 m=objects[source].transform;
                const float3 center=(m*float4(batch.mesh.center.xyz,1)).xyz;
                const float3 radius=batch.mesh.extent.xyz;
                const float3 extent=abs(m[0].xyz)*radius.x+abs(m[1].xyz)*radius.y+abs(m[2].xyz)*radius.z;
                keep=uint(intersects(view,center,extent));
            }
            const uint offset=simd_prefix_exclusive_sum(keep);
            if(keep)output[view.config.w*group.y+first+visible+offset]=objects[source];
            visible+=simd_sum(keep);
        }
    }
    if(lane==0)counts[group.y*(view.config.y+view.config.z)+view.config.y+group.x]=visible;
}

// Each view owns one ordered scan. SIMD prefix sums determine command slots
// without racing on an atomic draw counter when two surfaces share a depth.
kernel void emitDraws(device CommandStream* streams [[buffer(0)]],
                      constant CullView* views [[buffer(1)]],
                      device const MeshRange* meshes [[buffer(2)]],
                      device uint* cityIndices [[buffer(3)]],
                      device DrawStats* stats [[buffer(4)]],
                      device const InstanceBatch* batches [[buffer(5)]],
                      device uint* modelIndices [[buffer(6)]],
                      device const uint* counts [[buffer(11)]],
                      uint pass [[threadgroup_position_in_grid]],
                      uint threadId [[thread_index_in_threadgroup]],
                      uint lane [[thread_index_in_simdgroup]],
                      uint simdIndex [[simdgroup_index_in_threadgroup]],
                      uint simdCount [[simdgroups_per_threadgroup]],
                      uint groupSize [[threads_per_threadgroup]]){
    const uint4 config=views[pass].config;
    if(!config.x)return;
    const uint stride=config.y+config.z;
    const uint limit=config.x==8?config.y:stride;
    threadgroup uint totals[32];
    threadgroup uint2 geometry[32];
    uint written=0;
    uint2 sum=0;
    for(uint base=0;base<limit;base+=groupSize){
        const uint index=base+threadId;
        const uint n=index<limit?counts[pass*stride+index]:0u;
        const uint visible=(n!=0);
        const uint local=simd_prefix_exclusive_sum(visible);
        const uint active=simd_sum(visible);
        if(lane==0)totals[simdIndex]=active;
        threadgroup_barrier(mem_flags::mem_threadgroup);
        const uint contribution=lane<simdCount?totals[lane]:0u;
        const uint subtotal=simd_prefix_exclusive_sum(contribution);
        const uint prefix=simd_broadcast(subtotal,ushort(simdIndex));
        if(visible){
            const bool instance=index>=config.y;
            const uint model=index-config.y;
            const uint4 draw=instance?batches[model].mesh.draw:meshes[index].draw;
            const uint first=instance?batches[model].instances.x:0u;
            device uint* indices=instance?modelIndices:cityIndices;
            render_command cmd(streams[pass].icb,written+prefix+local);
            cmd.reset();
            cmd.draw_indexed_primitives(primitive_type::triangle,draw.z,indices+draw.y,n,draw.x,first);
            sum+=uint2(draw.z/3u*n,n);
        }
        written+=simd_sum(contribution);
        threadgroup_barrier(mem_flags::mem_threadgroup);
    }
    const uint2 subtotal=simd_sum(sum);
    if(lane==0)geometry[simdIndex]=subtotal;
    threadgroup_barrier(mem_flags::mem_threadgroup);
    if(simdIndex==0){
        const uint2 values=simd_sum(lane<simdCount?geometry[lane]:uint2(0));
        // First two fields are MTLIndirectCommandBufferExecutionRange.
        if(lane==0)stats[pass]={0u,written,values.x,values.y};
    }
}

bool reachesCell(float2 source,float2 center,float radiusSquared) {
    const float2 nearest=max(abs(source-center)-lightCell*.5f,0.f);
    return dot(nearest,nearest)<=radiusSquared+.02f;
}
kernel void binLights(constant Globals& g [[buffer(1)]],
                      constant float4* lights [[buffer(9)]],
                      device Neighborhood* cells [[buffer(10)]],
                      uint2 tid [[thread_position_in_grid]]){
    const float2 center=g.eye.xz+(float2(tid)+.5f-float(lightGridSide/2))*lightCell;
    uint3 lampBits=0,actorBits=0;
    if(1.-g.sun.w+.65*g.sky.x+.5*g.up.w>.01){
        for(uint i=0;i<uint(g.controls.y);++i){
            if(reachesCell(lights[i].xz,center,lampRangeSquared(lights[i].w)))lampBits[i>>5]|=1u<<(i&31);
        }
    }
    for(uint i=0;i<uint(g.controls.z)/2;++i){
        if(reachesCell(lights[96+2*i].xz,center,72.f))actorBits[i>>5]|=1u<<(i&31);
    }
    cells[tid.y*lightGridSide+tid.x]={lampBits,actorBits};
}
