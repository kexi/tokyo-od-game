import { MeshStandardMaterial, DataArrayTexture, type Material } from "./material";
import { InstancedMesh, Sprite, type Mesh } from "./scene";
import {
  PASS_SLOTS,
  type UniformLayout,
  ShaderInputs,
  Writer,
  type Node,
  raw,
  texture,
  wgslType,
} from "./shader";

// Frame data is shared by every draw in a view. The second binding changes
// offset per draw, including when one material is used by several objects.
const common = `
struct Light{ pos:vec4f, color:vec4f, direction:vec4f, cone:vec4f }
struct Frame{
 view:mat4x4f, proj:mat4x4f, eye:vec4f, screen:vec4f,
 sky:vec4f, ground:vec4f, sun:vec4f, sunlight:vec4f,
 lightVP:mat4x4f, options:vec4f, lights:array<Light,16>, sharedValues:array<vec4f,${PASS_SLOTS}>
}
@group(0) @binding(0) var<uniform> frame:Frame;
@group(0) @binding(1) var<storage,read> params:array<vec4f>;
@group(0) @binding(2) var depthMap:texture_depth_2d;
@group(0) @binding(3) var depthSampler:sampler_comparison;
@group(0) @binding(4) var skyMap:texture_2d<f32>;
@group(0) @binding(5) var skySampler:sampler;
fn encode(v:vec3f)->vec3f {
 let c=max(v,vec3f(0));
 return select(1.055*pow(c,vec3f(1./2.4))-0.055,12.92*c,c<=vec3f(0.0031308));
}
fn linearize(v:vec3f)->vec3f {
 return select(pow((v+0.055)/1.055,vec3f(2.4)),v/12.92,v<=vec3f(0.04045));
}
fn displayColor(c:vec4f)->vec4f{
 let a=mat3x3f(0.59719,0.076,0.0284, 0.35458,0.90834,0.13383, 0.04823,0.01566,0.83777);
 let b=mat3x3f(1.60475,-0.10208,-0.00327, -0.53108,1.10813,-0.07276, -0.07367,-0.00605,1.07602);
 let v=a*c.rgb*(frame.eye.w/0.6);
 let fit=(v*(v+0.0245786)-0.000090537)/(v*((v+0.432951)*0.983729)+0.238081);
 return vec4f(encode(saturate(b*fit)),c.a);
}
fn basis(m:mat4x4f)->mat3x3f{return mat3x3f(m[0].xyz,m[1].xyz,m[2].xyz);}
fn normalBasis(m:mat4x4f)->mat3x3f{
 let b=basis(m);
 return mat3x3f(b[0]/dot(b[0],b[0]),b[1]/dot(b[1],b[1]),b[2]/dot(b[2],b[2]));
}
fn visibility(p:vec3f,n:vec3f)->f32{
 if(frame.options.x==0 || params[6].w==0){return 1.;}
 let q=frame.lightVP*vec4f(p+n*frame.options.z,1);
 let st=q.xy*vec2f(0.5,-0.5)+0.5;
 if(any(st<vec2f(0))||any(st>vec2f(1))||q.z<0||q.z>1){return 1.;}
 return textureSampleCompareLevel(depthMap,depthSampler,st,q.z+frame.options.y);
}
fn environment(d:vec3f,roughness:f32)->vec3f{
 if(frame.screen.w<0){
   return mix(vec3f(.18),vec3f(.68,.72,.79),d.y*.5+.5);
 }
 let p=vec2f(atan2(d.z,d.x)/6.2831853+.5,acos(clamp(d.y,-1.,1.))/3.14159265);
 return textureSampleLevel(skyMap,skySampler,p,roughness*f32(textureNumLevels(skyMap)-1u)).rgb*frame.screen.w;
}
fn ggx(n:vec3f,v:vec3f,l:vec3f,rough:f32,f0:vec3f)->vec3f{
 let h=normalize(v+l);
 let a2=rough*rough*rough*rough;
 let nh=saturate(dot(n,h));
 let nv=saturate(dot(n,v));
 let nl=saturate(dot(n,l));
 let d=nh*nh*(a2-1.)+1.;
 let masking=nl*sqrt(nv*nv*(1.-a2)+a2)+nv*sqrt(nl*nl*(1.-a2)+a2);
 let f=f0+(1.-f0)*pow(1.-saturate(dot(v,h)),5.);
 return f*(0.5*a2/(3.14159265*max(d*d,1e-9)*max(masking,1e-5)));
}
`;
const lighting = `
 let diffuse=albedo.rgb*(1.-metal);
 let f0=mix(vec3f(.04),albedo.rgb,metal);
 let V=normalize(frame.eye.xyz-io.world);
 let sky=mix(frame.ground.rgb,frame.sky.rgb,N.y*.5+.5);
 let R=reflect(-V,N);
 let fresnel=f0+(max(vec3f(1.-rough),f0)-f0)*pow(1.-saturate(dot(V,N)),5.);
 var indirectDiffuse=diffuse*(sky/3.14159265+environment(N,1.)*.32);
 var indirectSpecular=environment(R,rough)*fresnel*(1.-.5*rough);
 let L=frame.sun.xyz;
 let direct=frame.sunlight.rgb*saturate(dot(N,L))*visibility(io.world,geomNormal);
 var directDiffuse=direct*diffuse/3.14159265;
 var directSpecular=direct*ggx(N,V,L,rough,f0);
 for(var k=0u;k<u32(frame.options.w);k++){
   let light=frame.lights[k];
   var delta=light.pos.xyz-io.world;
   var gain=1.;
   if(light.pos.w<0){
    delta=light.direction.xyz;
   }else{
    let dist=max(length(delta),.01);
    if(dist>light.pos.w){continue;}
    delta/=dist;
    let ratio=dist/light.pos.w;
    gain=pow(saturate(1.-ratio*ratio*ratio*ratio),2.)/pow(dist,light.color.w);
    if(light.cone.x>0){gain*=smoothstep(light.direction.w,light.cone.x,dot(-delta,light.direction.xyz));}
   }
   let radiance=light.color.rgb*gain*saturate(dot(N,delta));
   directDiffuse+=radiance*diffuse/3.14159265;
   directSpecular+=radiance*ggx(N,V,delta,rough,f0);
 }
`;

export type PassKind = "mesh" | "shadow" | "quad" | "sky";
const attributeType = (size: number) => (size === 1 ? "f32" : "vec" + size + "f");
export function program(
  mesh: Mesh,
  m: Material,
  kind: PassKind,
  fog: Node | null,
  display: boolean,
  pass: UniformLayout,
) {
  const inputs = new ShaderInputs(pass),
    v = new Writer(inputs, true),
    f = new Writer(inputs);
  const quad = kind === "quad" || kind === "sky",
    shadow = kind === "shadow";
  const a = mesh.geometry.attributes;
  const instanced = mesh instanceof InstancedMesh;
  const hasInstances = instanced && !!mesh.instanceColor;
  const names: string[] = [];
  const buffers: GPUVertexBufferLayout[] = [];
  const fields: string[] = [];
  function bind(name: string, size: number, instance = false) {
    const columns = size === 16 ? 4 : 1;
    const width = size / columns;
    const format = (width === 1 ? "float32" : "float32x" + width) as GPUVertexFormat;
    const attributes: GPUVertexAttribute[] = [];
    for (let i = 0; i < columns; i++) {
      const shaderLocation = fields.length;
      fields.push(`@location(${shaderLocation}) ${name}${columns > 1 ? i : ""}:${attributeType(width)}`);
      attributes.push({ shaderLocation, offset: i * 16, format });
    }
    buffers.push({ attributes, arrayStride: size * 4, stepMode: instance ? "instance" : "vertex" });
    names.push(name);
  }
  if (!quad) {
    bind("position", 3);
    if (!shadow) {
      if (a.normal) bind("normal", 3);
      if (a.uv) bind("uv", 2);
      if (m.vertexColors && a.color) bind("color", a.color.itemSize);
      if (hasInstances) bind("instanceColor", 3, true);
    }
    if (instanced) bind("instanceMatrix", 16, true);
  }
  const model =
    "mat4x4f(params[0],params[1],params[2],params[3])" +
    (instanced
      ? "*mat4x4f(input.instanceMatrix0,input.instanceMatrix1,input.instanceMatrix2,input.instanceMatrix3)"
      : "");
  if (quad) {
    v.line(
      "let p=vec2f(f32((idx<<1u)&2u),f32(idx&2u));io.uv=p;io.normal=vec3f(0,1,0);io.clip=vec4f(p*vec2f(2,-2)+vec2f(-1,1),0,1);",
    );
  } else {
    v.line(`let model=${model};var local=input.position;`);
    if (m.positionNode && !shadow) v.line("local=" + v.emit(m.positionNode) + ";");
    if (mesh instanceof Sprite) {
      // Cancelling the perspective divide keeps the taxi marker readable at every distance.
      const size = m.sizeAttenuation ? "" : "*(frame.proj*frame.view*model[3]).w";
      v.line(`let shift=(local.xy+0.5-params[7].xy)*vec2f(length(model[0].xyz),length(model[1].xyz))${size};
 io.world=model[3].xyz+transpose(basis(frame.view))*vec3f(shift,0);`);
    } else v.line("io.world=(model*vec4f(local,1)).xyz;");
    v.line("io.clip=frame.proj*(frame.view*vec4f(io.world,1));");
    if (!shadow) {
      if (m.vertexNode) v.line("io.clip=" + v.emit(m.vertexNode) + ";");
      v.line("io.normal=" + (a.normal ? "normalBasis(model)*input.normal" : "vec3f(0,1,0)") + ";");
      if (a.uv) v.line("io.uv=input.uv;");
      const color =
        m.vertexColors && a.color
          ? a.color.itemSize === 3
            ? "vec4f(input.color,1)"
            : "input.color"
          : "vec4f(1)";
      v.line("io.tint=" + color + (hasInstances ? "*vec4f(input.instanceColor,1)" : "") + ";");
    }
  }
  if (kind === "sky")
    f.line(`let theta=(io.uv.x-.5)*6.2831853;let phi=io.uv.y*3.14159265;
 io.world=vec3f(cos(theta)*sin(phi),cos(phi),sin(theta)*sin(phi));`);
  const reflectedLight = Object.fromEntries(
    ["directDiffuse", "directSpecular", "indirectDiffuse", "indirectSpecular"].map((key) => [
      key,
      raw("vec3", key),
    ]),
  );
  const builder = { context: { reflectedLight } };
  if (!shadow) {
    if (m.fragmentNode) {
      f.line("var result=" + f.emit(m.fragmentNode) + ";");
    } else {
      f.line(`let tint=params[4];let surface=params[6];
 var base=${quad ? "tint" : "vec4f(tint.rgb,1)*io.tint"};
 let view=basis(frame.view);
 let geomNormal=normalize(io.normal)${m.side === 2 ? "*select(-1.,1.,front)" : ""};
 var N=geomNormal;
 var viewN=view*N;
 let viewDir=normalize(view*(frame.eye.xyz-io.world));`);
      if (m.map) f.line("base*=" + f.emit(texture(m.map)) + ";");
      if (m.maskNode) f.line("if(!" + f.emit(m.maskNode) + "){discard;}");
      const color = m.colorNode ? f.emit(m.colorNode) : "base";
      f.line("var albedo=" + (m.colorNode?.kind === "vec3" ? "vec4f(" + color + ",1)" : color) + ";");
      f.line("albedo.a*=tint.a;if(albedo.a<surface.z){discard;}");
      if (m instanceof MeshStandardMaterial) {
        const rough = m.roughnessNode ? f.emit(m.roughnessNode) : "surface.x";
        const metal = m.metalnessNode ? f.emit(m.metalnessNode) : "surface.y";
        const packed =
          m.roughnessMap && m.roughnessMap === m.metalnessMap ? f.emit(texture(m.roughnessMap)) : null;
        const r = m.roughnessMap ? "*" + (packed ?? f.emit(texture(m.roughnessMap))) + ".g" : "";
        const b = m.metalnessMap ? "*" + (packed ?? f.emit(texture(m.metalnessMap))) + ".b" : "";
        f.line(`let rough=clamp(${rough}${r},.052,1.);let metal=saturate(${metal}${b});`);
        if (m.normalNode) f.line("viewN=" + f.emit(m.normalNode) + "; N=normalize(transpose(view)*viewN);");
        if (m.normalMap) {
          const bump = f.emit(texture(m.normalMap));
          f.line(`let dp1=dpdx(io.world);let dp2=dpdy(io.world);
 let uv1=dpdx(io.uv);let uv2=dpdy(io.uv);
 let tx=cross(dp2,N);let ty=cross(N,dp1);
 let T=tx*uv1.x+ty*uv2.x;let B=tx*uv1.y+ty*uv2.y;
 let norm=inverseSqrt(max(max(dot(T,T),dot(B,B)),1e-14));
 let normalTex=vec3f(params[7].zw,1.)*(${bump}.xyz*2.-1.);
 N=normalize(mat3x3f(T*norm,B*norm,N)*normalTex);viewN=view*N;`);
        }
        f.line(lighting);
        const lightingModel = m.setupLightingModel();
        f.run(() => {
          lightingModel.start(builder);
          lightingModel.ambientOcclusion(builder);
        });
        f.line(`
 if(params[8].x>0.){
   let coat=params[8].x;
   let gloss=max(.052,params[8].y);
   let reflectance=.04+.96*pow(1.-saturate(dot(V,geomNormal)),5.);
   let gain=1.-coat*reflectance;
   directDiffuse*=gain; indirectDiffuse*=gain;
   directSpecular=directSpecular*gain+coat*direct*ggx(geomNormal,V,L,gloss,vec3f(.04));
   indirectSpecular=indirectSpecular*gain+coat*reflectance*environment(reflect(-V,geomNormal),gloss);
 }
 if(any(params[9].rgb>vec3f(0))){
   let invR=1./max(.07,params[9].w*params[9].w);
   let nh=saturate(dot(N,normalize(V+L)));
   let distribution=(2.+invR)*pow(max(0.,1.-nh*nh),.5*invR)/6.2831853;
   directSpecular+=params[9].rgb*direct*distribution/max(.1,4.*(saturate(dot(N,V))+saturate(dot(N,L))-saturate(dot(N,V))*saturate(dot(N,L))));
 }
 `);
        const emission = m.emissiveNode
          ? f.emit(m.emissiveNode)
          : "params[5].rgb" + (m.emissiveMap ? "*" + f.emit(texture(m.emissiveMap)) + ".rgb" : "");
        f.line("let lit=directDiffuse+directSpecular+indirectDiffuse+indirectSpecular+" + emission + ";");
      } else f.line("let lit=albedo.rgb;");
      f.line("var result=vec4f(" + f.emit(m.setupLighting(builder)) + ",albedo.a);");
    }
    if (fog && m.fog && !quad) f.line("result=" + f.emit(fog) + ";");
    if (display && !quad) f.line("result=displayColor(result);");
    if (m.premultipliedAlpha) f.line("result=vec4f(result.rgb*result.a,result.a);");
    f.line("return result;");
  }
  const varyings = [
    "@builtin(position) clip:vec4f",
    "@location(0) world:vec3f",
    "@location(1) uv:vec2f",
    "@location(2) normal:vec3f",
    "@location(3) tint:vec4f",
  ];
  for (const [expr, name] of inputs.varyings) {
    varyings.push(`@location(${varyings.length - 1}) ${name}:${wgslType(expr)}`);
    v.line("io." + name + "=" + v.emit(expr) + ";");
  }
  for (const [name, k] of inputs.attributes)
    bind(name, k === "float" ? 1 : Number(k.slice(-1)), a[name]?.isInstancedBufferAttribute);
  const properties = Array.from(
    inputs.properties,
    ([name, k]) => "var " + name + ":" + wgslType(raw(k, "")) + ";",
  ).join("\n");
  const bindings = inputs.textures.map(
    (
      { value },
      i,
    ) => `@group(1) @binding(${i * 2}) var tex${i}:texture_2d${value instanceof DataArrayTexture ? "_array" : ""}<f32>;
 @group(1) @binding(${i * 2 + 1}) var smp${i}:sampler;`,
  );
  const code = `${common}
 ${bindings.join("\n")}
 ${quad ? "" : "struct Vertex{" + fields.join(",") + "}"}
 struct Varyings{${varyings.join(",")}}
 @vertex fn vs(${quad ? "@builtin(vertex_index) idx:u32" : "input:Vertex"})->Varyings{
 var io:Varyings;
 ${v.lines.join("\n")}
 return io;
 }
 @fragment fn fs(interpolated:Varyings,@builtin(front_facing) front:bool)->@location(0) vec4f{
 var io=interpolated;
 ${properties}
 ${shadow ? "return vec4f(0);" : f.lines.join("\n")}
 }`;
  return { code, inputs, names, buffers };
}
