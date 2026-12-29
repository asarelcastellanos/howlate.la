import { MercatorCoordinate, type CustomLayerInterface, type Map } from 'maplibre-gl';

// Centre, bearing in radians from east, length, span, spring height, rise, skin.
export type Vault = [number,number,number,number,number,number,number,number];
export type Roof = {vault:Vault,lines?:string,portal?:boolean};

// One curved cross-section for concrete portals and lightweight metal canopies.
// The same unit mesh serves every span. Its edges roll under into a dark soffit.
export function roofs(map:Map, visible:()=>Roof[]):CustomLayerInterface {
  let program:WebGLProgram, vao:WebGLVertexArrayObject, buffer:WebGLBuffer;
  let matrix:WebGLUniformLocation|null, profile:WebGLUniformLocation|null;
  let count=0;
  const arcs=24;
  const places=new WeakMap<Roof,{x:number,y:number,unit:number,c:number,s:number}>();
  function placeOf(roof:Roof) {
    let place=places.get(roof);
    if (!place) {
      const [lng,lat,a]=roof.vault;
      const {x,y}=MercatorCoordinate.fromLngLat([lng,lat]);
      const unit=new MercatorCoordinate(x,y).meterInMercatorCoordinateUnits();
      place={x,y,unit,c:Math.cos(a)*unit,s:Math.sin(a)*unit};
      places.set(roof,place);
    }
    return place;
  }
  const transform=new Float32Array(16);
  return {
    id:'curved-roofs',type:'custom',renderingMode:'3d',
    onAdd(_,gl) {
      program=gl.createProgram()!;
      function shader(type:number,source:string) {
        const part=gl.createShader(type)!;
        gl.shaderSource(part,source);
        gl.compileShader(part);
        gl.attachShader(program,part);
        gl.deleteShader(part);
      }
      shader(gl.VERTEX_SHADER,`#version 300 es
        layout(location=0) in vec3 p;
        uniform mat4 transform;
        uniform vec4 profile;
        out vec3 coord;
        void main() {
          coord=p;
          float h=sqrt(max(0.,1.-p.y*p.y));
          float x=p.x*(1.-.055*pow(abs(p.y),12.));
          gl_Position=transform*vec4(x,p.y,profile.x+h*profile.y+p.z*profile.z,1.);
        }`);
      shader(gl.FRAGMENT_SHADER,`#version 300 es
        precision highp float;
        in vec3 coord;
        uniform vec4 profile;
        out vec4 pixel;
        void main(){
          float u=abs(coord.x),v=abs(coord.y);
          float light=sqrt(max(0.,1.-v*v));
          vec3 shell=mix(vec3(.36,.47,.53),vec3(.83,.88,.89),light);
          shell+=.06*coord.y;
          if(profile.w>.5) shell=mix(shell,vec3(.25,.34,.40),.47);
          float seam=abs(fract(coord.x*3.5)-.5);
          shell*=1.-.17*(1.-smoothstep(.008,.008+fwidth(seam),seam));
          if(u>.89 || v>.991) shell=vec3(.88,.91,.9);
          if(coord.z<.99) shell=vec3(.16,.24,.29);
          if(coord.z>.22 && coord.z<.44) shell=vec3(1.,.86,.58);
          pixel=vec4(shell,1.);
        }`);
      gl.linkProgram(program);
      if(!gl.getProgramParameter(program,gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program) || 'Roof shader failed');
      matrix=gl.getUniformLocation(program,'transform');
      profile=gl.getUniformLocation(program,'profile');
      const data:number[]=[];
      const quad=(a:number[],b:number[],c:number[],d:number[])=>data.push(...a,...b,...c,...a,...c,...d);
      for(let i=0;i<arcs;i++){
        const a=-Math.cos(i*Math.PI/arcs),b=-Math.cos((i+1)*Math.PI/arcs);
        for (const z of [0,1]) quad([-1,a,z],[1,a,z],[1,b,z],[-1,b,z]);
        for (const x of [-1,1]) quad([x,a,0],[x,b,0],[x,b,1],[x,a,1]);
      }
      for(const y of [-1,1]) quad([-1,y,0],[1,y,0],[1,y,1],[-1,y,1]);
      count=data.length/3;
      vao=gl.createVertexArray()!;
      buffer=gl.createBuffer()!;
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
      gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(data),gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0,3,gl.FLOAT,false,0,0);
      gl.bindVertexArray(null);
    },
    render(gl,{defaultProjectionData:{mainMatrix:m}}) {
      const zoom=map.getZoom();
      if(zoom<15) return;
      const bounds=map.getBounds();
      const seen=visible().filter(({vault,portal})=>(!portal || zoom>=16) && bounds.contains([vault[0],vault[1]]));
      if (!seen.length) return;
      gl.useProgram(program);
      gl.bindVertexArray(vao);
      gl.disable(gl.CULL_FACE);
      gl.enable(gl.DEPTH_TEST);
      gl.depthMask(true);
      for(const roof of seen){
        const {vault:[,,,length,width,base,rise,skin],portal,lines}=roof;
        const {x,y,unit,c,s}=placeOf(roof);
        const vertical=lines && !portal ? 1+Math.max(0,18-zoom)/3 : 1;
        for(let i=0;i<4;i++){
          transform[i]=(m[i]*c-m[4+i]*s)*length/2;
          transform[i+4]=(-m[i]*s-m[4+i]*c)*width/2;
          transform[i+8]=m[i+8]*unit*vertical;
          transform[i+12]=m[i+12]+m[i]*x+m[i+4]*y;
        }
        gl.uniformMatrix4fv(matrix,false,transform);
        gl.uniform4f(profile,base,rise,skin,portal?1:0);
        gl.drawArrays(gl.TRIANGLES,0,count);
      }
      gl.bindVertexArray(null);
    },
    onRemove(_,gl) {
      gl.deleteBuffer(buffer);
      gl.deleteVertexArray(vao);
      gl.deleteProgram(program);
    },
  };
}
