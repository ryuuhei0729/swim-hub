/**
 * 夜のプールの水面。水面の法線（img/water.webp のRG）で視線を曲げ、
 *   下: 屈折した先の底（タイル・コースライン・光の網目）を、水の吸収で深くする
 *   上: 反射した先の室内（天井の照明・奥の窓）を、フレネルで重ねる
 * という順に、実際の光の道すじどおりに1画素ずつ計算する。
 */
const VS = `#version 300 es
in vec2 p;void main(){gl_Position=vec4(p,0.,1.);}`;
const FS = `#version 300 es
precision highp float;
uniform vec2 res;uniform float t,go,pitch,side,fov;uniform sampler2D wt;out vec4 o;
const float DEPTH=1.9,CEIL=7.5,FAR=62.;
vec2 G(vec2 q,float b){
  vec2 a=texture(wt,q/2.9+vec2(t*.013,-t*.009),b).rg-.5,c=texture(wt,mat2(.83,.56,-.56,.83)*q/6.7+vec2(-t*.007,t*.006),b).rg-.5,d=texture(wt,mat2(.6,-.8,.8,.6)*q/17.+vec2(t*.003,t*.0025),b).rg-.5;
  return a*.40+c*.75+d*.95;
}
float cau(vec2 q){float a=texture(wt,q/2.6+vec2(t*.016,t*.011),.6).b,b=texture(wt,mat2(.8,.6,-.6,.8)*q/3.3-vec2(t*.013,-t*.010),.6).b;return a*b*2.6+(a+b)*.22;}
vec3 floorC(vec2 q){
  vec2 fw=max(fwidth(q),vec2(1e-4)),g=abs(fract(q/.20)-.5)*.20;float gr=max(smoothstep(.0985-fw.x*1.2,.0995,g.x),smoothstep(.0985-fw.y*1.2,.0995,g.y))*exp(-max(fw.x,fw.y)*9.);
  float n=fract(sin(dot(floor(q/.20),vec2(12.9,78.2)))*43758.5);vec3 c=mix(vec3(.145,.275,.330),vec3(.190,.335,.390),n);c=mix(c,vec3(.075,.150,.185),gr*.7);
  float lx=abs(mod(q.x+1.25,2.5)-1.25),w=.125;return mix(c,vec3(.012,.028,.055),1.-smoothstep(w-fw.x,w+fw.x,lx));
}
vec3 room(vec3 P,vec3 r){
  vec3 c=mix(vec3(.010,.018,.030),vec3(.020,.034,.052),smoothstep(0.,.5,r.z));
  float w=(FAR-P.y)/max(r.y,1e-3),z=P.z+r.z*w,x=P.x+r.x*w;                    // 奥の壁一面の窓。暮れ方の空
  if(z<CEIL&&r.y>0.){float m=smoothstep(.04,.42,abs(fract(x/4.2)-.5)*4.2)*smoothstep(.2,1.3,z)*(1.-smoothstep(5.2,6.8,z));c=mix(vec3(.012,.020,.032),mix(vec3(1.02,.60,.34),vec3(.10,.17,.32),smoothstep(.4,4.6,z)),m);}
  return c;
}
vec3 aces(vec3 x){return clamp((x*(2.51*x+.03))/(x*(2.43*x+.59)+.14),0.,1.);}
void main(){
  vec2 s=(gl_FragCoord.xy-.5*res)/res.y;float cp=cos(pitch),sp=sin(pitch);
  vec3 ro=vec3(side,go,1.55),d=normalize(vec3(s.x*fov,1.,s.y*fov));vec3 rd=vec3(d.x,d.y*cp+d.z*sp,-d.y*sp+d.z*cp);
  rd.z=min(rd.z,-.012);float k=ro.z/-rd.z;vec3 P=ro+rd*k;P.z=0.;
  float far=smoothstep(4.,40.,k);vec2 g=G(P.xy,k*.035)*mix(.155,.075,far);vec3 n=normalize(vec3(-g,1.));
  float cosi=max(dot(-rd,n),0.),F=.02+.98*pow(1.-cosi,5.);
  vec3 rf=refract(rd,n,.75);float path=DEPTH/max(-rf.z,.05);vec2 Q=P.xy+rf.xy*path;
  float lit=.40+.60*exp(-pow((abs(Q.x)-5.2)/3.4,2.));                         // 側面の水中灯
  vec3 fl=floorC(Q)*(.30+cau(Q)*1.35)*lit*vec3(.80,1.,1.02)*1.35;
  vec3 ab=exp(-(path+DEPTH*.6)*vec3(.62,.155,.085));vec3 sc=vec3(.002,.026,.048)*(1.-exp(-path*.42))*(.5+lit);
  vec3 under=fl*ab+sc;
  vec3 rr=reflect(rd,n);rr.z=abs(rr.z);vec3 c=mix(under,room(P,normalize(rr)),clamp(F,0.,1.));
  c=mix(c,vec3(.016,.030,.048),smoothstep(46.,62.,k)*.5);
  c=aces(c*1.02);c=pow(c,vec3(.4545));c=mix(c,c*c*(3.-2.*c),.35);
  c+=(fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.5453)-.5)/255.*1.6;o=vec4(c,1.);
}`;

export class Surface {
  constructor(canvas, src, ready) {
    const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'low-power' }); if (!gl) throw new Error('webgl2');
    const sh = (k, s) => { const x = gl.createShader(k); gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(x)); return x; };
    const p = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(p); gl.useProgram(p);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW); const a = gl.getAttribLocation(p, 'p'); gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
    this.u = Object.fromEntries(['res', 't', 'go', 'pitch', 'side', 'fov'].map((k) => [k, gl.getUniformLocation(p, k)])); Object.assign(this, { gl, canvas, ok: false, q: 1 });
    const im = new Image(); im.onload = () => { waterTexture(gl, im); this.ok = true; ready(); }; im.src = src; this.im = im;
  }
  resize() {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight, d = Math.min(devicePixelRatio || 1, 1.6, Math.sqrt(2.1e6 / Math.max(1, w * h))) * this.q, W = Math.round(w * d), H = Math.round(h * d);
    if (W !== this.canvas.width || H !== this.canvas.height) { this.canvas.width = W; this.canvas.height = H; } this.w = w;
  }
  draw({ t, go, pitch, side = 0, fov = 1 }) {
    if (!this.ok || !this.w) return; const { gl, u, canvas: c } = this; gl.viewport(0, 0, c.width, c.height);
    gl.uniform2f(u.res, c.width, c.height); gl.uniform1f(u.t, t); gl.uniform1f(u.go, go); gl.uniform1f(u.pitch, pitch); gl.uniform1f(u.side, side); gl.uniform1f(u.fov, fov); gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  destroy() { const { gl } = this; release(this, [gl.getParameter(gl.CURRENT_PROGRAM)], [gl.getParameter(gl.ARRAY_BUFFER_BINDING)]); }
}
/**
 * 後片付け。1つの canvas からは同じコンテキストしか取れず、捨てると次に起動しても描けない。
 * そのため、canvas が画面に残っている間（開発時の2回目の起動の前）は中身だけを消し、画面から外れていたらコンテキストごと捨てる。
 */
export function release(s, programs, buffers) {
  const { gl, canvas, im } = s; s.ok = false; im.onload = null; if (gl.isContextLost()) return;
  if (!canvas.isConnected) { gl.getExtension('WEBGL_lose_context')?.loseContext(); return; }
  gl.deleteTexture(gl.getParameter(gl.TEXTURE_BINDING_2D)); gl.useProgram(null); buffers.forEach((b) => gl.deleteBuffer(b));
  for (const p of programs) { for (const x of gl.getAttachedShaders(p)) gl.deleteShader(x); gl.deleteProgram(p); }
}
/**
 * 水面を画面に置いて動かす。見えている間だけ描き、重い端末では解像度を下げる。
 * view() は、その時に描くもの（Surface なら目の位置 { go, pitch, side, fov }）を返す。Type には Pool も渡せる。
 */
export function mountWater({ sec, canvas, signal, mq, view, Type = Surface }) {
  let water, clock = 20, last = 0, drawn = 0, raf = 0, seen = false, count = 0, sum = 0;
  const paint = () => { const v = view(); if (v) water?.draw({ t: clock, ...v }); };
  const tick = (now) => {
    raf = 0; if (!seen || document.hidden) return; if (now - last < 30) return loop();
    const dt = (now - last) / 1000; last = now; if (!mq.matches) clock += Math.min(.05, dt);
    if (dt < .5) { sum += dt; if (++count === 24) { if (sum / 24 > .052 && water && water.q > .5) { water.q *= .8; water.resize(); } count = sum = 0; } }
    if (now - drawn > 24) paint(); if (!mq.matches) loop();
  };
  const loop = () => { if (!raf) raf = requestAnimationFrame(tick); };
  try { water = new Type(canvas, '/lp/img/water.webp', () => { canvas.parentElement.classList.add('live'); loop(); }); } catch { /* 静止画のまま */ }
  const io = new IntersectionObserver(([e]) => { seen = e.isIntersecting; if (seen) { last = performance.now(); loop(); } }); io.observe(sec);
  document.addEventListener('visibilitychange', loop, { signal }); signal.addEventListener('abort', () => { io.disconnect(); cancelAnimationFrame(raf); water?.destroy(); canvas.parentElement.classList.remove('live'); });
  return {
    fit() { water?.resize(); paint(); },
    /** 動きを減らす設定の時だけ、その場で描く */
    still() { if (mq.matches) paint(); },
    /** 文字や線と位置を合わせたい時に、待たずに描く */
    now() { drawn = performance.now(); paint(); },
  };
}
/** 水の素材（RG=法線の傾き、B=光の網目）をつなぎ目なく敷く */
export function waterTexture(gl, im) {
  const x = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, x); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, im); gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); const e = gl.getExtension('EXT_texture_filter_anisotropic'); if (e) gl.texParameterf(gl.TEXTURE_2D, e.TEXTURE_MAX_ANISOTROPY_EXT, 8);
  for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.REPEAT); return x;
}
