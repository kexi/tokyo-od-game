import { MeshStandardMaterial, type Material } from "./material";
import { InstancedMesh, MAX_BOUNCE_PATCHES, Sprite, type Mesh } from "./scene";
import {
  PASS_SLOTS,
  type UniformLayout,
  ShaderInputs,
  Writer,
  type Node,
  DepthNode,
  raw,
  texture,
  wgslType,
} from "./shader";

/**
 * 画質 › 空の映り込み なし: the studio's light (environment below, when the scene has no environment map),
 * a grey room lit from above: floor straight down, ceiling straight up, blended by the direction's height.
 */
export const STUDIO = { floor: 0.18, ceiling: [0.68, 0.72, 0.79] } as const;

// Frame data is shared by every draw in a view. The second binding is a material's values: its
// offset changes with the material, not with the mesh. A mesh's own matrix is in `models`, at the
// draw's instance index, so meshes that share a geometry and a material are one instanced draw.
const common = `
struct Light{ pos:vec4f, color:vec4f, direction:vec4f, cone:vec4f }
struct DiffusePatch{ center:vec4f, radiance:vec4f }
struct Frame{
 view:mat4x4f, proj:mat4x4f, eye:vec4f, screen:vec4f,
 sky:vec4f, ground:vec4f, sun:vec4f, sunlight:vec4f,
 lightVP:mat4x4f, options:vec4f, lights:array<Light,16>, sharedValues:array<vec4f,${PASS_SLOTS}>,
 bounce:array<DiffusePatch,${MAX_BOUNCE_PATCHES}>
}
@group(0) @binding(0) var<uniform> frame:Frame;
@group(0) @binding(1) var<storage,read> params:array<vec4f>;
@group(0) @binding(2) var depthMap:texture_depth_2d;
@group(0) @binding(3) var depthSampler:sampler_comparison;
@group(0) @binding(4) var skyMap:texture_2d<f32>;
@group(0) @binding(5) var skySampler:sampler;
@group(0) @binding(6) var<storage,read> models:array<mat4x4f>;
fn encode(v:vec3f)->vec3f {
 let c=max(v,vec3f(0));
 return select(1.055*pow(c,vec3f(1./2.4))-0.055,12.92*c,c<=vec3f(0.0031308));
}
fn linearize(v:vec3f)->vec3f {
 return select(pow((v+0.055)/1.055,vec3f(2.4)),v/12.92,v<=vec3f(0.04045));
}
fn toneMapAces(color:vec3f)->vec3f{
 let a=mat3x3f(0.59719,0.076,0.0284, 0.35458,0.90834,0.13383, 0.04823,0.01566,0.83777);
 let b=mat3x3f(1.60475,-0.10208,-0.00327, -0.53108,1.10813,-0.07276, -0.07367,-0.00605,1.07602);
 let v=a*color/0.6;
 let fit=(v*(v+0.0245786)-0.000090537)/(v*((v+0.432951)*0.983729)+0.238081);
 return saturate(b*fit);
}
fn toneMapAgx(color:vec3f)->vec3f{
 let toRec2020=mat3x3f(0.6274,0.0691,0.0164, 0.3293,0.9195,0.088, 0.0433,0.0113,0.8956);
 let inset=mat3x3f(0.856627153315983,0.137318972929847,0.11189821299995, 0.0951212405381588,0.761241990602591,0.0767994186031903, 0.0482516061458583,0.101439036467562,0.811302368396859);
 let outset=mat3x3f(1.1271005818144368,-0.1413297634984383,-0.14132976349843826, -0.11060664309660323,1.157823702216272,-0.11060664309660294, -0.016493938717834573,-0.016493938717834257,1.2519364065950405);
 let toSrgb=mat3x3f(1.6605,-0.1246,-0.0182, -0.5876,1.1329,-0.1006, -0.0728,-0.0083,1.1187);
 var c=max(inset*(toRec2020*color),vec3f(1e-10));
 c=clamp((log2(c)+12.47393)/(4.026069+12.47393),vec3f(0),vec3f(1));
 let x2=c*c;
 let x4=x2*x2;
 c=15.5*x4*x2-40.14*x4*c+31.96*x4-6.868*x2*c+0.4298*x2+0.1191*c-0.00232;
 c=pow(max(vec3f(0),outset*c),vec3f(2.2));
 return clamp(toSrgb*c,vec3f(0),vec3f(1));
}
fn toneMapNeutral(color:vec3f)->vec3f{
 let start=0.76;
 let d=0.24;
 let x=min(color.r,min(color.g,color.b));
 let offset=select(0.04,x-6.25*x*x,x<0.08);
 var c=color-offset;
 let peak=max(c.r,max(c.g,c.b));
 if(peak<start){return c;}
 let shown=1.-d*d/(peak+d-start);
 c*=shown/peak;
 let g=1.-1./(0.15*(peak-shown)+1.);
 return mix(c,vec3f(shown),g);
}
fn displayColor(c:vec4f)->vec4f{
 return vec4f(encode(toneMapAces(c.rgb*frame.eye.w)),c.a);
}
fn pcgHash(seed:u32)->f32{
 let state=seed*747796405u+2891336453u;
 let word=((state>>((state>>28u)+4u))^state)*277803737u;
 return f32((word>>22u)^word)*(1./4294967296.);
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
 // Four bilinear comparisons on a rotated grid. Fade a caster out over the last 2% of
 // the light frustum so that the shadow edge does not travel with the camera.
 let texel=1./vec2f(textureDimensions(depthMap));
 let a=vec2f(.69,.26)*texel;
 let b=vec2f(-.26,.69)*texel;
 let depth=q.z+frame.options.y;
 let edge=min(st,1.-st);
 let pcf=textureSampleCompareLevel(depthMap,depthSampler,st+a,depth)
         +textureSampleCompareLevel(depthMap,depthSampler,st-a,depth)
         +textureSampleCompareLevel(depthMap,depthSampler,st+b,depth)
         +textureSampleCompareLevel(depthMap,depthSampler,st-b,depth);
 return mix(1.,pcf*.25,smoothstep(0.,.02,min(edge.x,edge.y)));
}
fn environment(d:vec3f,roughness:f32)->vec3f{
 if(frame.screen.w<0){
   return mix(vec3f(${STUDIO.floor}),vec3f(${STUDIO.ceiling}),d.y*.5+.5);
 }
 let p=vec2f(atan2(d.z,d.x)/6.2831853+.5,acos(clamp(d.y,-1.,1.))/3.14159265);
 return textureSampleLevel(skyMap,skySampler,p,roughness*f32(textureNumLevels(skyMap)-1u)).rgb*frame.screen.w;
}
// The sky's light on a surface facing n, as three's PMREM gives it at roughness 1 (a lobe about n):
// the 16 × 8 mip at n and at six points 45° from it (the cosine lobe's mean angle), cosine-weighted.
// Why not one sample: a lone tap is one value for every facing at the last mip, and at a finer mip
// an upward face reads the equirect's pole, whose texel depends on the azimuth (the sun's side).
fn irradiance(n:vec3f)->vec3f{
 if(frame.screen.w<0){
   return environment(n,1.);
 }
 let level=max(f32(textureNumLevels(skyMap))-5.,0.);
 let t=normalize(select(vec3f(0,1,0),vec3f(1,0,0),abs(n.y)>.9)-n*select(n.y,n.x,abs(n.y)>.9));
 let b=cross(n,t);
 var sum=sampleSky(n,level);
 for(var k=0;k<6;k++){
   let a=f32(k)*1.0471976;
   sum+=sampleSky(normalize(n+(t*cos(a)+b*sin(a))),level)*.70710678;
 }
 return sum/(1.+6.*.70710678);
}
fn sampleSky(d:vec3f,level:f32)->vec3f{
 let p=vec2f(atan2(d.z,d.x)/6.2831853+.5,acos(clamp(d.y,-1.,1.))/3.14159265);
 return textureSampleLevel(skyMap,skySampler,p,level).rgb*frame.screen.w;
}
// Projected solid angle of a disc divided by pi, with two cosine terms for
// oblique views. Finite area keeps the result bounded even at the kerb.
fn reflectedDiffuse(p:vec3f,n:vec3f)->vec3f{
 var incoming=vec3f(0);
 for(var i=0u;i<u32(frame.sky.w);i++){
   let disc=frame.bounce[i];
   let d=disc.center.xyz-p;
   let d2=max(dot(d,d),.0001);
   let r2=disc.center.w;
   let facing=max(0.,dot(d,n))*max(0.,-d.y);
   let extent=1.-smoothstep(4.*r2,16.*r2,d2);
   incoming+=disc.radiance.rgb*(extent*facing*r2/(d2*(d2+r2)));
 }
 return incoming;
}
fn fifth(x:f32)->f32{return x*x*x*x*x;}
fn halfVector(v:vec3f,l:vec3f)->vec3f{
 let h=v+l;
 return h*inverseSqrt(max(dot(h,h),1e-8));
}
// Height-correlated Smith GGX. The cross product keeps 1 - (n.h)^2 precise near the peak.
fn ggx(n:vec3f,v:vec3f,l:vec3f,rough:f32,f0:vec3f)->vec3f{
 let h=halfVector(v,l);
 let alpha=rough*rough;
 let nh=saturate(dot(n,h));
 let nv=saturate(dot(n,v));
 let nl=saturate(dot(n,l));
 let tangent=cross(n,h);
 let denom=dot(tangent,tangent)+nh*nh*alpha*alpha;
 let peak=select(0.,alpha/max(denom,1e-6),nh>0. && dot(h,h)>.999);
 let masking=nl*sqrt(mix(nv*nv,1.,alpha*alpha))+nv*sqrt(mix(nl*nl,1.,alpha*alpha));
 let f=f0+(1.-f0)*fifth(1.-saturate(dot(v,h)));
 return f*(.5*peak*peak/(3.14159265*max(masking,1e-5)));
}
// Burley diffuse: a matte wall and a polished one return different amounts at grazing angles.
fn diffuseLobe(n:vec3f,v:vec3f,l:vec3f,r:f32)->f32{
 let lh=saturate(dot(l,halfVector(v,l)));
 let edge=2.*r*lh*lh-.5;
 return (1.+edge*fifth(1.-saturate(dot(n,l))))*(1.+edge*fifth(1.-saturate(dot(n,v))))/3.14159265;
}
// Analytic split-sum approximation (Karis). Keep the scale and bias together for the
// coloured conductor, dielectric and clear coat paths.
fn integratedSpecular(f0:vec3f,nv:f32,r:f32)->vec3f{
 let c=vec4f(1.,.0425,1.04,-.04)+r*vec4f(-1.,-.0275,-.572,.022);
 let a=min(c.x*c.x,exp2(-9.28*nv))*c.x+c.y;
 let ab=vec2f(-1.04,1.04)*a+c.zw;
 return saturate(f0*ab.x+ab.y);
}
`;
const lighting = (marked: boolean) => `
 let f0=mix(vec3f(.04),albedo.rgb,metal);
 let V=normalize(frame.eye.xyz-io.world);
 let sky=mix(frame.ground.rgb,frame.sky.rgb,N.y*.5+.5);
 let R=reflect(-V,N);
 let nv=saturate(dot(N,V));
 // Variance of the final shading normal, including relief smaller than a pixel.
 let nx=dpdx(N);
 let ny=dpdy(N);
 let variance=min(.12,.16*(dot(nx,nx)+dot(ny,ny)));
 let rough=sqrt(sqrt(min(1.,baseRough*baseRough*baseRough*baseRough+variance)));
 let fresnel=integratedSpecular(f0,nv,rough);
 let diffuse=albedo.rgb*(1.-metal)*(1.-fresnel);
 let horizon=saturate(1.+dot(R,geomNormal));
 let reflection=fresnel*horizon*horizon;
 var indirectDiffuse=diffuse*(sky/3.14159265+irradiance(N)+reflectedDiffuse(io.world,N));
 var mirrored=max(reflection.r,max(reflection.g,reflection.b));
 var indirectSpecular=environment(R,rough)*reflection;
 let L=frame.sun.xyz;
 let direct=frame.sunlight.rgb*saturate(dot(N,L))*visibility(io.world,geomNormal);
 var directDiffuse=direct*diffuse*diffuseLobe(N,V,L,rough);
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
   directDiffuse+=radiance*diffuse*diffuseLobe(N,V,delta,rough);
   ${marked ? "if(light.cone.y>0.){continue;}" : ""}
   directSpecular+=radiance*ggx(N,V,delta,rough,f0);
 }
`;

/** Stands for the line that names the mesh's matrix until the program knows where it is read from. */
const MODEL = "/*model*/";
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
  // The shadow pass places a caster as three does (castShadowPositionNode, else positionNode) and
  // cuts an alpha-tested or masked one out by its colour's alpha.
  const placement = shadow ? (m.castShadowPositionNode ?? m.positionNode) : m.positionNode;
  const cutsShadow = shadow && (m.alphaTest > 0 || m.maskNode !== null);
  const shaded = !shadow || cutsShadow;
  if (!quad) {
    bind("position", 3);
    if (shaded) {
      if (a.normal) bind("normal", 3);
      if (a.uv) bind("uv", 2);
      if (m.vertexColors && a.color) bind("color", a.color.itemSize);
      if (hasInstances) bind("instanceColor", 3, true);
    }
    if (instanced) bind("instanceMatrix", 16, true);
  }
  // The matrix is with the material's values (slots 0–3, a block per mesh) where the instance index
  // counts something else, and where the fragment stage reads it (it has no instance index).
  const ownBlock =
    quad || instanced || Object.values(a).some((attribute) => attribute?.isInstancedBufferAttribute);
  // As in three, an instance's matrix is applied to positionLocal before the material's
  // positionNode, and modelWorldMatrix is the mesh's own.
  const instance = instanced
    ? "mat4x4f(input.instanceMatrix0,input.instanceMatrix1,input.instanceMatrix2,input.instanceMatrix3)"
    : null;
  if (quad) {
    v.line(
      "let p=vec2f(f32((idx<<1u)&2u),f32(idx&2u));io.uv=p;io.normal=vec3f(0,1,0);io.clip=vec4f(p*vec2f(2,-2)+vec2f(-1,1),0,1);",
    );
  } else {
    v.line(MODEL);
    if (instance) v.line(`let instance=${instance};var local=(instance*vec4f(input.position,1)).xyz;`);
    else v.line("var local=input.position;");
    if (placement) v.line("local=" + v.emit(placement) + ";");
    if (mesh instanceof Sprite) {
      // Cancelling the perspective divide keeps the taxi marker readable at every distance.
      const size = m.sizeAttenuation ? "" : "*(frame.proj*frame.view*model[3]).w";
      v.line(`let shift=(local.xy+0.5-params[7].xy)*vec2f(length(model[0].xyz),length(model[1].xyz))${size};
 io.world=model[3].xyz+transpose(basis(frame.view))*vec3f(shift,0);`);
    } else v.line("io.world=(model*vec4f(local,1)).xyz;");
    v.line("io.clip=frame.proj*(frame.view*vec4f(io.world,1));");
    if (shaded) {
      if (m.vertexNode && !shadow) v.line("io.clip=" + v.emit(m.vertexNode) + ";");
      const normalModel = instance ? "normalBasis(model*instance)" : "normalBasis(model)";
      v.line("io.normal=" + (a.normal ? normalModel + "*input.normal" : "vec3f(0,1,0)") + ";");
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
  f.line(MODEL);
  const reflectedLight = Object.fromEntries(
    ["directDiffuse", "directSpecular", "indirectDiffuse", "indirectSpecular"].map((key) => [
      key,
      raw("vec3", key),
    ]),
  );
  const builder = { context: { reflectedLight }, material: m };
  v.builder = f.builder = builder;
  /** The surface's colour up to the alpha cut: the colour pass and an alpha-cut shadow share it. */
  const surface = () => {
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
    if (m.opacityNode) f.line("albedo.a*=" + f.emit(m.opacityNode) + ";");
    f.line("albedo.a*=tint.a;if(albedo.a<surface.z){discard;}");
  };
  if (cutsShadow) surface();
  if (!shadow) {
    if (m.fragmentNode) {
      f.line("var result=" + f.emit(m.fragmentNode) + ";");
    } else {
      surface();
      if (m instanceof MeshStandardMaterial) {
        const rough = m.roughnessNode ? f.emit(m.roughnessNode) : "surface.x";
        const metal = m.metalnessNode ? f.emit(m.metalnessNode) : "surface.y";
        const packed =
          m.roughnessMap && m.roughnessMap === m.metalnessMap ? f.emit(texture(m.roughnessMap)) : null;
        const r = m.roughnessMap ? "*" + (packed ?? f.emit(texture(m.roughnessMap))) + ".g" : "";
        const b = m.metalnessMap ? "*" + (packed ?? f.emit(texture(m.metalnessMap))) + ".b" : "";
        f.line(`let baseRough=clamp(${rough}${r},.052,1.);let metal=saturate(${metal}${b});`);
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
        const lightingModel = m.setupLightingModel();
        f.line(lighting(lightingModel.diffuseOnlyForMarkedLights));
        f.run(() => {
          lightingModel.start(builder);
          lightingModel.ambientOcclusion(builder);
        });
        f.line(`
 if(params[8].x>0.){
   let coat=params[8].x;
   let gloss=max(.052,params[8].y);
   let reflectance=integratedSpecular(vec3f(.04),saturate(dot(V,geomNormal)),gloss).x;
   let gain=1.-coat*reflectance;
   directDiffuse*=gain; indirectDiffuse*=gain;
   directSpecular=directSpecular*gain+coat*direct*ggx(geomNormal,V,L,gloss,vec3f(.04));
   indirectSpecular=indirectSpecular*gain+coat*reflectance*environment(reflect(-V,geomNormal),gloss);
   mirrored=mirrored*gain+coat*reflectance;
 }
 if(any(params[9].rgb>vec3f(0))){
   let invR=1./max(.07,params[9].w*params[9].w);
   let nh=saturate(dot(N,halfVector(V,L)));
   let distribution=(2.+invR)*pow(max(0.,1.-nh*nh),.5*invR)/6.2831853;
   directSpecular+=params[9].rgb*direct*distribution/max(.1,4.*(saturate(dot(N,V))+saturate(dot(N,L))-saturate(dot(N,V))*saturate(dot(N,L))));
 }
 `);
        if (!m.specularLit) f.line("directSpecular=vec3f(0);indirectSpecular=vec3f(0);mirrored=0.;");
        const emission = m.emissiveNode
          ? f.emit(m.emissiveNode)
          : "params[5].rgb" + (m.emissiveMap ? "*" + f.emit(texture(m.emissiveMap)) + ".rgb" : "");
        f.line("let lit=directDiffuse+directSpecular+indirectDiffuse+indirectSpecular+" + emission + ";");
      } else f.line("let lit=albedo.rgb;");
      f.line("var result=vec4f(" + f.emit(m.setupLighting(builder)) + ",albedo.a);");
      // How much of the reflected sky an opaque surface took, for world/streetMirror.ts (marksMirrors).
      // One that says it shines (render/untonemapped.ts SHINES) keeps its own mark.
      if (m instanceof MeshStandardMaterial && !m.transparent)
        f.line("if(frame.ground.w>0. && result.a<=1.){result.a=1.-saturate(mirrored)*params[8].z;}");
    }
    if (fog && m.fog && !quad) f.line("result=" + f.emit(fog) + ";");
    if (display && !quad) f.line("result=displayColor(result);");
    if (m.premultipliedAlpha) f.line("result=vec4f(result.rgb*result.a,result.a);");
    f.line("return result;");
  }
  const readsModel = f.lines.some((line) => line !== MODEL && /\bmodel\b/.test(line));
  const own = "let model=mat4x4f(params[0],params[1],params[2],params[3]);";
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
  // An attribute the material reads that is already bound (vertex colours read by a node too, as the
  // expressway entrance gates do) is the same input: a second binding redefines it in the WGSL.
  for (const [name, k] of inputs.attributes)
    if (!names.includes(name))
      bind(name, k === "float" ? 1 : Number(k.slice(-1)), a[name]?.isInstancedBufferAttribute);
  const properties = Array.from(
    inputs.properties,
    ([name, k]) => "var " + name + ":" + wgslType(raw(k, "")) + ";",
  ).join("\n");
  const bindings = inputs.textures.map((node, i) => {
    if (node instanceof DepthNode) {
      const samples = node.target.samples > 1 ? "multisampled_" : "";
      return `@group(1) @binding(${i * 2}) var tex${i}:texture_depth_${samples}2d;`;
    }
    const dimension = node.dimension === "2d-array" ? "2d_array" : node.dimension;
    return `@group(1) @binding(${i * 2}) var tex${i}:texture_${dimension}<f32>;
 @group(1) @binding(${i * 2 + 1}) var smp${i}:sampler;`;
  });
  // Values that differ from mesh to mesh (a person's pose, body.ts) need a block for each. Known only
  // here: the varyings above are the last to name one.
  const posed = inputs.uniforms.some(({ source }) => source.objectUpdate);
  const blockPerMesh = ownBlock || readsModel || posed;
  const vertexModel = blockPerMesh ? own : "let model=models[drawIndex];";
  const vertexCode = v.lines.map((line) => (line === MODEL ? vertexModel : line)).join("\n");
  const fragmentCode = f.lines.map((line) => (line === MODEL ? (readsModel ? own : "") : line)).join("\n");
  const code = `${common}
 ${bindings.join("\n")}
 ${quad ? "" : "struct Vertex{" + fields.join(",") + "}"}
 struct Varyings{${varyings.join(",")}}
 @vertex fn vs(${quad ? "@builtin(vertex_index) idx:u32" : "input:Vertex,@builtin(instance_index) drawIndex:u32"})->Varyings{
 var io:Varyings;
 ${vertexCode}
 return io;
 }
 @fragment fn fs(interpolated:Varyings,@builtin(front_facing) front:bool)->@location(0) vec4f{
 var io=interpolated;
 ${properties}
 ${shadow ? fragmentCode + "\nreturn vec4f(0);" : fragmentCode}
 }`;
  // Even a fully opaque caster can move vertices using its own displacement map.
  // Equal shader code alone cannot guarantee the same bound texture.
  const readsParams = shaded || inputs.textures.length > 0 || vertexCode.includes("params[");
  return { code, inputs, names, buffers, blockPerMesh, readsParams };
}
