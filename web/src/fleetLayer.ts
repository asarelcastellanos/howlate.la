import type { CustomLayerInterface, Map, MercatorCoordinate } from 'maplibre-gl';
import type { Vehicle } from './live';

// A shared low-detail mesh. Coordinates are in vehicle widths, with +Y forward.
// Each instance supplies the position, bearing, size and paint of one car.
function miniature() {
  const vertices:number[] = [];
  function box(w:number,l:number,z:number,h:number,y:number,paint:number) {
    const corners = [-1,1].flatMap(side => [-1,1].flatMap(end =>
      [0,1].map(top => [side*w/2,y+end*l/2,z+h*top])));
    function face(a:number,b:number,c:number,d:number,light:number) {
      for (const i of [a,b,c,a,c,d]) vertices.push(...corners[i],paint,light);
    }
    face(0,2,3,1,.8);
    face(4,6,7,5,.68);
    face(0,4,5,1,.74);
    face(2,6,7,3,.9);
    face(1,3,7,5,1);
  }
  box(.91,2.55,.03,.2,0,0); // chassis
  box(1,2.8,.22,.38,0,1);
  box(.99,2.79,.6,.38,0,0); // windows
  for(const y of [-1.31,-.6,.08,.78,1.32]) box(1,.08,.6,.38,y,1);
  box(1,2.8,.98,.13,0,2);
  box(.9,2.68,1.11,.06,0,1);
  box(.68,.83,1.17,.09,-.42,2);
  box(.8,.32,1.17,.03,1,0); // front windshield
  for(const x of [-.32,.32]) {
    const start=vertices.length;
    box(.17,.06,.4,.09,1.4,2);
    for(let i=start;i<vertices.length;i+=5) vertices[i]+=x;
  }
  return new Float32Array(vertices);
}

export function fleetLayer(map:Map, snapshot:()=>{markers:Vehicle[],values:Float64Array},
  project:(point:[number,number])=>MercatorCoordinate):CustomLayerInterface {
  let program:WebGLProgram, vao:WebGLVertexArrayObject, mesh:WebGLBuffer, instances:WebGLBuffer;
  let matrix:WebGLUniformLocation|null;
  let count=0, size=0;
  let uploaded:Float64Array|undefined;
  let previousZoom=-1;
  const center=project([-118.25,34.05]);
  const meters=center.meterInMercatorCoordinateUnits();
  const transform=new Float32Array(16);
  let data=new Float32Array(0);
  return {
    id:'miniatures',type:'custom',renderingMode:'3d',
    onAdd(_,gl) {
      uploaded=undefined;
      program=gl.createProgram()!;
      function shader(type:number,source:string) {
        const part=gl.createShader(type)!;
        gl.shaderSource(part,source);
        gl.compileShader(part);
        if (!gl.getShaderParameter(part,gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(part) ?? 'Fleet shader failed');
        gl.attachShader(program,part);
        gl.deleteShader(part);
      }
      shader(gl.VERTEX_SHADER,`#version 300 es
        layout(location=0) in vec3 point;
        layout(location=1) in vec2 surface;
        layout(location=2) in vec4 pose;
        layout(location=3) in vec4 paint;
        uniform mat4 matrix;
        out vec4 color;
        void main(){
          vec2 xy=pose.xy + mat2(pose.z,pose.w,pose.w,-pose.z)*point.xy;
          gl_Position=matrix*vec4(xy,point.z*length(pose.zw),1.);
          vec3 rgb=surface.x<0.5 ? vec3(.09,.14,.19) : surface.x>1.5 ? vec3(.95,.96,.97) : paint.rgb;
          color=vec4(rgb*surface.y*paint.a,paint.a);
        }`);
      shader(gl.FRAGMENT_SHADER,`#version 300 es
        precision mediump float;
        in vec4 color;
        out vec4 result;
        void main(){ result=color; }`);
      gl.linkProgram(program);
      if(!gl.getProgramParameter(program,gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? 'Fleet program failed');
      matrix=gl.getUniformLocation(program,'matrix');
      vao=gl.createVertexArray()!;
      gl.bindVertexArray(vao);
      mesh=gl.createBuffer()!;
      gl.bindBuffer(gl.ARRAY_BUFFER,mesh);
      const vertices=miniature();
      size=vertices.length/5;
      gl.bufferData(gl.ARRAY_BUFFER,vertices,gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0,3,gl.FLOAT,false,20,0);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1,2,gl.FLOAT,false,20,12);
      instances=gl.createBuffer()!;
      gl.bindBuffer(gl.ARRAY_BUFFER,instances);
      for(const i of [2,3]) {
        gl.enableVertexAttribArray(i);
        gl.vertexAttribPointer(i,4,gl.FLOAT,false,32,(i-2)*16);
        gl.vertexAttribDivisor(i,1);
      }
      gl.bindVertexArray(null);
    },
    render(gl,{defaultProjectionData:{mainMatrix:m}}) {
      const {markers,values}=snapshot();
      if (!markers.length) return;
      // Keep translation in double precision until the origin is near downtown.
      for(let i=0;i<4;i++) {
        transform[i]=m[i]*meters;
        transform[i+4]=m[i+4]*meters;
        transform[i+8]=m[i+8]*meters;
        transform[i+12]=m[i+12]+m[i]*center.x+m[i+4]*center.y;
      }
      const zoom=map.getZoom();
      if (values!==uploaded || zoom!==previousZoom) {
        const screenWidth=Math.max(5,Math.min(12,zoom-5))/(512*2**zoom*meters);
        if(data.length<markers.length*16) data=new Float32Array(markers.length*16);
        count=0;
        markers.forEach((v,i)=>{
          const j=i*4;
          const p=project([values[j],values[j+1]]);
          const angle=values[j+2]*Math.PI/180;
          const width=Math.max(v.rail ? 6.1 : 4.2,screenWidth);
          const c=Math.cos(angle)*width,s=Math.sin(angle)*width;
          const rgb=parseInt(v.color.slice(1),16);
          const cars=v.rail ? 2 : 1;
          for(let car=0;car<cars;car++) {
            const shift=(car-(cars-1)/2)*2.94;
            data.set([(p.x-center.x)/meters+shift*s,(p.y-center.y)/meters-shift*c,c,s,
              (rgb>>16)/255,((rgb>>8)&255)/255,(rgb&255)/255,values[j+3]],count++*8);
          }
        });
        gl.bindBuffer(gl.ARRAY_BUFFER,instances);
        gl.bufferData(gl.ARRAY_BUFFER,data.subarray(0,count*8),gl.DYNAMIC_DRAW);
        uploaded=values;
        previousZoom=zoom;
      }
      gl.useProgram(program);
      gl.uniformMatrix4fv(matrix,false,transform);
      gl.bindVertexArray(vao);
      gl.disable(gl.CULL_FACE);
      gl.enable(gl.DEPTH_TEST);
      gl.depthMask(true);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
      gl.drawArraysInstanced(gl.TRIANGLES,0,size,count);
      gl.bindVertexArray(null);
    },
    onRemove(_,gl) {
      gl.deleteBuffer(mesh);
      gl.deleteBuffer(instances);
      gl.deleteVertexArray(vao);
      gl.deleteProgram(program);
    }
  };
}
