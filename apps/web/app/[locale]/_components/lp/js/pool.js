import { release, waterTexture } from './surface.js';
import { JOINTS, KICKS, SLOW, phase, pose, surface } from './swimmer.js';
import { ramp, smooth } from './kit.js';
/**
 * レース中の50mプール。スタンドから望遠で狙った画を、水面（surface.js）と同じ光の計算で描く。
 *   水: 屈折した底のタイルとコースライン、天井の灯りと窓の反射、泳いだ跡の波
 *   泡: 水に混ざった気泡のにごり、水面のレース状の泡、入水で跳ねる水滴（点で描く）
 *   人: 関節（swimmer.js）に肉をつけ、水の上はそのまま、水の下は屈折させて描く
 *
 *   座標はメートル。x: 0（スタート側の壁）〜50、y: 真ん中が0で手前が正、z: 水面が0。nレーンの中心は laneY(n)。
 */
export const laneY = (n) => (4.5 - n) * 2.5;
/** シェーダーに書き込む小数 */
const fl = (x) => x.toFixed(3);
const VS = `#version 300 es
in vec2 p;void main(){gl_Position=vec4(p,0.,1.);}`;
const FS = `#version 300 es
precision highp float;
uniform vec2 pp;uniform float f,t;uniform vec3 ro;uniform vec2 pit;uniform vec4 sw[8];uniform vec3 cap[8];uniform vec4 mk;uniform vec4 ma;uniform vec3 jt[136];uniform vec3 skin[8];uniform vec3 suit[8];uniform sampler2D wt;out vec4 o;
const float DEPTH=1.5,R=.072;
float h1(vec2 q){return fract(sin(dot(q,vec2(12.9898,78.233)))*43758.5453);}
float n(vec2 q){vec2 i=floor(q),e=fract(q);e=e*e*(3.-2.*e);return mix(mix(h1(i),h1(i+vec2(1,0)),e.x),mix(h1(i+vec2(0,1)),h1(i+vec2(1,1)),e.x),e.y);}
const mat2 M=mat2(.8,.6,-.6,.8);
float fb(vec2 q){float s=n(q)*.5;q=M*q*2.03;s+=n(q)*.27;q=M*q*2.11;s+=n(q)*.15;q=M*q*2.07;return s+n(q)*.08;}
// 白く泡立つ所と、レース状に残る所
float lace(vec2 q){float a=1.-abs(2.*fb(q)-1.),b=1.-abs(2.*fb(q*2.3+4.)-1.);return a*.62+b*.38;}
vec2 G(vec2 q,float b){
  vec2 a=texture(wt,q/2.9+vec2(t*.013,-t*.009),b).rg-.5,c=texture(wt,mat2(.83,.56,-.56,.83)*q/6.7+vec2(-t*.007,t*.006),b).rg-.5,d=texture(wt,mat2(.6,-.8,.8,.6)*q/17.+vec2(t*.003,t*.0025),b).rg-.5;
  return a*.42+c*.70+d*.80;
}
float cau(vec2 q){float a=texture(wt,q/2.8+vec2(t*.016,t*.011),.6).b,b=texture(wt,mat2(.8,.6,-.6,.8)*q/3.5-vec2(t*.013,-t*.010),.6).b;return a*b*2.6+(a+b)*.22;}
vec3 tile(vec2 q,vec2 fw){vec2 g=abs(fract(q/.20)-.5)*.20;float gr=max(smoothstep(.0985-fw.x*1.2,.0995,g.x),smoothstep(.0985-fw.y*1.2,.0995,g.y))*exp(-max(fw.x,fw.y)*11.);
  vec3 c=mix(vec3(.150,.300,.355),vec3(.200,.365,.420),h1(floor(q/.20)));return mix(c,vec3(.075,.155,.190),gr*.65);}
vec3 floorC(vec2 q){
  vec2 fw=max(fwidth(q),vec2(1e-4));fw=min(fw,vec2(.4));vec3 c=tile(q,fw);
  float ly=abs(mod(q.y+2.5,2.5)-1.25),bar=(1.-smoothstep(.125-fw.y,.125+fw.y,ly))*smoothstep(2.-fw.x,2.+fw.x,q.x)*smoothstep(2.-fw.x,2.+fw.x,50.-q.x);
  float ex=min(abs(q.x-2.),abs(q.x-48.)),tee=(1.-smoothstep(.125-fw.x,.125+fw.x,ex))*(1.-smoothstep(.5-fw.y,.5+fw.y,ly));
  c=mix(c,vec3(.010,.024,.048),max(bar,tee));
  float rs=abs(mod(q.y+1.25-.28,2.5)-1.25);return c*(1.-.42*(1.-smoothstep(.03,.16,rs)));                   // コースロープの影
}
vec3 room(vec3 P,vec3 r,float cl){
  vec3 c=mix(vec3(.012,.020,.032),vec3(.020,.034,.052),smoothstep(0.,.6,r.z));
  float k=(13.-P.z)/max(r.z,.02);vec2 q=P.xy+r.xy*k;                                                  // 天井の灯り
  if(cl>0.&&q.y>-24.){float a=abs(mod(q.y+3.,6.)-3.),b=abs(mod(q.x,7.5)-3.75);c+=vec3(.9,.93,.9)*(1.-smoothstep(.22,.55,a))*(1.-smoothstep(2.6,3.0,b))*smoothstep(-24.,-20.,q.y);}
  if(r.y<0.){float w=(-26.-P.y)/r.y,z=P.z+r.z*w,x=P.x+r.x*w;if(z<12.){float m=smoothstep(.05,.40,abs(fract(x/4.2)-.5)*4.2)*smoothstep(.5,1.6,z)*(1.-smoothstep(9.,11.5,z));c=mix(vec3(.012,.020,.032),mix(vec3(1.35,.74,.40),vec3(.13,.21,.38),smoothstep(1.,8.,z)),m);}}
  return c;
}
// ロープ1本。ry=最も近いロープのy
vec4 rope(vec3 a,vec3 d,float px){
  if(a.x+d.x*(-a.z/d.z)<-2.)return vec4(0.);
  float y0=a.y+d.y*((.012-a.z)/d.z),ry=clamp(floor((y0+.04)/2.5+.5),-4.,4.)*2.5;vec2 e=vec2(ry,.012)-a.yz,u=d.yz;float L=length(u);u/=L;
  float al=dot(e,u),s=e.x*u.y-e.y*u.x,r=R;if(al<0.)return vec4(0.);float cv=1.-smoothstep(r-px,r+px,abs(s));if(cv<=0.)return vec4(0.);
  float nd=clamp(s/r,-1.,1.),ks=sqrt(max(0.,1.-nd*nd));vec2 N=-u*ks+vec2(-u.y,u.x)*nd;float k=(al-r*ks)/L,x=a.x+d.x*k,z=.012+N.y*r;
  cv*=smoothstep(-.012,.004,z)*step(.0,x)*step(x,50.);float m=min(x,50.-x),gv=abs(fract(x/.105)-.5)*2.,fz=clamp(px*22.,0.,1.);
  vec3 c=m<5.?vec3(.62,.045,.035):(abs(m-15.)<.16||abs(x-25.)<.16?vec3(.80,.36,.03):(fract(m/2.5)<.5?vec3(.030,.120,.34):vec3(.62,.66,.68)));
  float gr=mix(smoothstep(.0,.28,gv)*.75+.25,.80,fz);vec3 nn=normalize(vec3((fract(x/.105)-.5)*.9*(1.-fz),N));
  float df=.26+.55*max(dot(nn,normalize(vec3(.15,-.45,.85))),0.),sp=pow(max(dot(reflect(normalize(d),nn),normalize(vec3(.1,-.62,.78))),0.),26.);
  return vec4(c*df*gr*.92+sp*vec3(1.,.86,.70)*.55*gr,cv);
}
// ── 泳ぐ人。関節をつないだ円すいを、なめらかにつなげる
int gi;
#define J(k) jt[gi+k]
float cn(vec3 p,vec3 a,vec3 b,float ra,float rb){vec3 d=b-a,q=p-a;float h=clamp(dot(q,d)/dot(d,d),0.,1.);return length(q-d*h)-mix(ra,rb,h);}
float sm(float a,float b,float k){float h=max(k-abs(a-b),0.)/k;return min(a,b)-h*h*k*.25;}
float hd(vec3 p){return (length((p-J(16))/vec3(.128,.086,.108))-1.)*.09;}
float arms(vec3 p){float d=9.;for(int j=0;j<8;j+=4){float a=sm(cn(p,J(j),J(j+1),.052,.041),cn(p,J(j+1),J(j+2),.043,.027),.03);d=min(d,sm(a,cn(p,J(j+2),J(j+3),.036,.017),.03));}return d;}
float legs(vec3 p){float d=9.;for(int j=8;j<16;j+=4){float a=sm(cn(p,J(j),J(j+1),.086,.055),cn(p,J(j+1),J(j+2),.056,.033),.04);d=min(d,sm(a,cn(p,J(j+2),J(j+3),.036,.016),.03));}return d;}
float body(vec3 p){
  vec3 m=(J(0)+J(4))*.5;float d=sm(cn(p,mix(J(0),m,.38),J(8),.100,.090),cn(p,mix(J(4),m,.38),J(12),.100,.090),.08);
  d=sm(d,cn(p,J(0),J(4),.064,.064),.09);d=sm(d,cn(p,m,J(16),.062,.055),.06);d=sm(d,legs(p),.05);d=sm(d,arms(p),.06);return min(d,hd(p));
}
// 視線 a+d*k をたどり、(近づいた所の k, そこでのすき間) を返す
vec2 hitB(vec3 a,vec3 d,float L){float k=0.,mn=9.,mk=0.;for(int s=0;s<20;s++){float e=body(a+d*k);if(e<mn){mn=e;mk=k;}if(e<.003)break;k+=max(e*.92,.006);if(k>L)break;}return vec2(mk,mn);}
vec3 nrm(vec3 p){const vec2 e=vec2(.006,-.006);return normalize(e.xyy*body(p+e.xyy)+e.yyx*body(p+e.yyx)+e.yxy*body(p+e.yxy)+e.xxx*body(p+e.xxx));}
vec3 paint(vec3 p,int i){
  if(hd(p)<.006)return p.z<J(16).z-.012&&p.x>J(16).x-.05?skin[i]:cap[i];
  vec3 m=(J(0)+J(4))*.5,h=(J(8)+J(12))*.5,ax=h-m;float t=dot(p-m,ax)/dot(ax,ax);
  return t>.80&&arms(p)>.012&&(t<1.05||min(cn(p,J(8),mix(J(8),J(9),.68),.086,.065),cn(p,J(12),mix(J(12),J(13),.68),.086,.065))<.035)?suit[i]:skin[i];
}
vec3 aces(vec3 x){return clamp((x*(2.51*x+.03))/(x*(2.43*x+.59)+.14),0.,1.);}
void main(){
  vec2 s=(gl_FragCoord.xy-pp)/f;vec3 rd=normalize(vec3(s.x,-pit.x-s.y*pit.y,-pit.y+s.y*pit.x));                 // pit=(cos,sin)。奥は -y
  rd.z=min(rd.z,-.02);float k=ro.z/-rd.z,px=k/f;vec3 P=ro+rd*k;P.z=0.;vec3 c;float glow=0.;
  bool wet=P.x>0.&&P.x<50.&&abs(P.y)<10.;
  if(wet){
    float bl=log2(max(1.,px*150.))*.75;vec2 g=G(P.xy,bl)*.15;float foam=0.,bub=0.,lt=.6,shade=1.;vec4 cp=vec4(0.);float vis=0.;vec3 lo=vec3(0.);bool near=false;float wash=0.;
    int i=int(clamp(floor(4.5-P.y/2.5+.5),1.,8.))-1;vec4 q=sw[i];float v=P.y-(3.5-float(i))*2.5,u=q.x-P.x,on=q.w;
    if(on>0.){
      float up=smoothstep(6.,9.,P.x),surf=smoothstep(6.5,9.5,q.x)*on,ju=max(u,0.),wall=1.-smoothstep(.85,1.18,abs(v));
      // 水中を進むあいだは、にごりだけを残す
      float w=.24+.055*ju,core=exp(-pow(v/w,2.)),live=step(0.,u)*smoothstep(0.,.35,u)*mix(.10,1.,up);
      float bk=max(u-2.2,0.),D=mix(.30,1.,smoothstep(1.35,2.15,u))*core*live*((.34+.34*n(vec2(P.x*2.7+q.x*.6+t*.5,v*4.)))*(1.-step(2.2,u))+step(2.2,u)*(exp(-bk/1.7)*.62+exp(-bk/7.)*.20));bub=(D*1.1+core*live*exp(-ju/13.)*.30);
      // 足もとの蹴り上げ
      float kick=exp(-pow((u-1.95)/.40,2.)-pow(v/.25,2.))*surf*(.75+.35*sin(q.y*${fl(KICKS * Math.PI * 2)}))*step(q.x,49.38);
      // 頭が押し分ける波と、両わきへ広がる波
      float e=abs(v)-(.16+.33*max(u+.15,0.)),A=exp(-ju/5.5)*exp(-e*e*7.)*surf*wall*smoothstep(-.2,1.1,u)*(.25+.75*n(P.xy*vec2(1.6,2.4)+vec2(t*.3,0.)));g+=vec2(-.16,sign(v)*.42)*A*sin(e*13.+.6);
      g.x+=surf*.20*exp(-pow((u+.30)/.16,2.)-pow(v/.24,2.));g.x+=surf*.10*sin(u*2.6)*exp(-ju/5.)*exp(-v*v*1.6)*step(0.,u);
      float ruff=(D*1.5+A*.5)*wall;g+=(texture(wt,P.xy*1.15+vec2(t*.05,0.)).rg-.5)*ruff*.80+(texture(wt,P.xy*.52-vec2(0.,t*.04)).rg-.5)*wall*smoothstep(-1.,2.,u)*exp(-ju/22.)*.34*surf;
      // 腕の入水: 左右交互。しぶきは、2.1m 進むあいだに消える
      float arm=0.;for(int j=0;j<2;j++){float z=min(fract(q.y+float(j)*.5)*${fl(SLOW)},1.),sd=j==0?1.:-1.;vec2 m=vec2(u+.50-z*2.1,v-sd*(.30+z*.05));arm+=exp(-dot(m*vec2(1.,1.25),m)*(24.-z*17.))*exp(-z*3.4)*1.25;}arm*=surf*step(q.x,49.38);
      // 飛び込みと、タッチの瞬間のしぶき
      float dv=exp(-pow((P.x-3.8)/.9,2.)-pow(v/.5,2.))*smoothstep(2.,4.4,q.x)*(1.-smoothstep(6.,19.,q.x)),tc=exp(-pow((P.x-49.45)/.45,2.)-pow(v/.55,2.))*smoothstep(48.0,49.3,q.x)*(1.-q.z*.8);
      // 肩と腰のわきを流れる泡
      float sd2=exp(-pow((abs(v)-.25)/.09,2.))*smoothstep(-.05,.45,u)*(1.-smoothstep(1.5,2.2,u))*surf*(.35+.65*n(P.xy*3.1+vec2(t*.6,0.)));
      float E=D+kick*.85+arm*.9+dv*.85+tc*.7+sd2*.62;bub+=(kick+arm+dv+tc)*.6;
      if(E>.02){vec2 z=P.xy*vec2(3.1,4.2)+vec2(t*.12,q.x*.02);float N=lace(z),N2=lace(z+vec2(.10,-.16));foam=smoothstep(1.02,1.42,N+E*.92)*.96;foam=max(foam,smoothstep(.86,.99,N)*smoothstep(.03,.30,E)*.62);lt=clamp(.42+(N-N2)*3.4+(fb(P.xy*vec2(2.2,3.4))-.5)*.9,.0,1.);}
      // 水中の影
      vec2 b=vec2((u-.95)/1.0,v/.20);shade=1.-.55*exp(-dot(b,b)*1.3)*max(surf,.7*smoothstep(1.,3.,q.x)*on);
      // 水の上に出ている体
      gi=i*17;vis=smoothstep(2.6,3.8,q.x)*on;if(vis>0.&&u>-.85&&u<2.45&&abs(v)<1.2){
        lo=vec3(q.x,(3.5-float(i))*2.5,0.);near=true;float k0=(ro.z-.46)/-rd.z,L=k-k0;vec3 a=ro+rd*k0-lo;vec2 h=hitB(a,rd,L);float cv=(1.-smoothstep(0.,px*1.3,h.y))*vis;
        if(cv>0.){vec3 H=a+rd*h.x;float wv=.085*(fb((H+lo).xy*vec2(3.2,4.6)+vec2(t*.5,0.))-.36);cv*=smoothstep(-.010,.010,H.z-wv);if(cv>0.){vec3 N=nrm(H);float df=.22+.60*max(dot(N,normalize(vec3(.2,-.45,.85))),0.)+.20*max(dot(N,normalize(vec3(-.3,.8,.45))),0.),sp=pow(max(dot(reflect(rd,N),normalize(vec3(.1,-.62,.78))),0.),34.);
          wash=(1.-smoothstep(.0,.035,H.z-wv))*.8;cp=vec4(paint(H,i)*df+vec3(1.,.90,.78)*sp*.55+vec3(.16,.22,.26)*pow(1.-max(dot(N,-rd),0.),4.)*.6,cv);}}
      }
    }
    vec3 N=normalize(vec3(-g,1.));float ci=max(dot(-rd,N),0.),F=.02+.98*pow(1.-ci,5.);
    vec3 rf=refract(rd,N,.75);float path=DEPTH/max(-rf.z,.05);vec2 Q=P.xy+rf.xy*path;vec3 fl;float zz=0.;
    float lit=.50+.50*exp(-pow((abs(Q.y)-9.)/4.2,2.));
    if(Q.y<-10.||Q.x<0.||Q.x>50.){float a=Q.y<-10.?(-10.-P.y)/rf.y:(Q.x<0.?-P.x:50.-P.x)/rf.x;path=a;zz=rf.z*a;vec2 W=vec2(Q.y<-10.?P.x+rf.x*a:P.y+rf.y*a,zz);fl=tile(W,vec2(px*2.));if(Q.y>=-10.){float ly=abs(mod(W.x+2.5,2.5)-1.25);fl=mix(fl,vec3(.010,.024,.048),(1.-smoothstep(.115,.135,ly)));}fl*=.42+cau(W*.8)*.7;}
    else fl=floorC(Q)*(.50+cau(Q)*.3);
    fl*=lit*vec3(.74,.98,1.04)*.90*shade;
    vec3 ab=exp(-(path+DEPTH*.6)*vec3(.60,.150,.085)),sc=vec3(.002,.028,.052)*(1.-exp(-path*.42))*(.5+lit);
    vec3 un=fl*ab+sc;
    // 水の中の体。水面で曲がった視線の先
    if(near){vec2 h=hitB(P-lo,rf,1.15/max(-rf.z,.2));float cv=(1.-smoothstep(0.,px*1.6,h.y))*vis;if(cv>0.){vec3 H=P-lo+rf*h.x,N2=nrm(H);
      vec3 bc=paint(H,i)*(.30+.55*max(N2.z,0.)+.12*max(N2.y,0.)+cau((H+lo).xy)*.55*max(N2.z+.2,0.));un=mix(un,bc*exp(-(h.x*1.1+max(-H.z,0.)*.6)*vec3(.60,.150,.085))+vec3(.002,.028,.052)*(1.-exp(-h.x*.6)),cv);}}
    un=mix(un,vec3(.050,.190,.225)*(.65+lit*.6),clamp(bub*(.45+.75*fb(P.xy*vec2(1.7,2.6))),0.,.80));
    vec3 rr=reflect(rd,N);rr.z=abs(rr.z)+.01;rr=normalize(rr);vec3 rm=room(P,rr,1.);vec4 rp=rope(P,rr,px*1.5);rm=mix(rm,rp.rgb,rp.a);
    c=mix(un,rm,clamp(F,0.,1.));
    c=mix(c,mix(vec3(.12,.22,.28),vec3(.86,.80,.72),lt),clamp(foam,0.,1.));
    for(int j=0;j<4;j++){float a=ma[j];if(a>0.){float dx=abs(P.x+N.x*.25-mk[j]);float ln=(1.-smoothstep(.022,.022+px*1.4,dx))*(1.-foam*.55)+.16*exp(-dx*9.);float yy=P.y-1.25;glow+=a*ln*(1.-smoothstep(1.12,1.17,abs(yy)));}}
    c=mix(c,mix(cp.rgb,vec3(.80,.80,.76),wash*smoothstep(.35,.62,lace(P.xy*vec2(4.,6.)+t*.2))),cp.a);
  }else{
    // プールサイドの濡れた石
    vec2 a=abs(fract(P.xy/1.25)-.5)*1.25;float gr=max(smoothstep(.621-px,.6235,a.x),smoothstep(.621-px,.6235,a.y))*exp(-px*20.),w=smoothstep(.25,.75,fb(P.xy*.9+3.));
    vec3 st=mix(vec3(.050,.058,.064),vec3(.082,.090,.096),fb(P.xy*7.))*(1.-gr*.6)*(1.-w*.45)*.62;vec3 N=normalize(vec3(G(P.xy*1.4,3.)*.05+(vec2(fb(P.xy*5.),fb(P.xy*5.+9.))-.5)*.10,1.));
    float F=.02+.98*pow(1.-max(dot(-rd,N),0.),5.);vec3 rr=reflect(rd,N);rr.z=abs(rr.z)+.01;c=st+(room(P,normalize(rr),0.)+vec3(.16,.19,.22)*smoothstep(.2,.9,rr.z))*F*mix(.30,.85,w);
    float ex=max(max(-P.x,P.x-50.),abs(P.y)-10.);c=mix(c,vec3(.36,.40,.42)*(.55+.3*fb(P.xy*20.)),1.-smoothstep(.30,.30+px,ex));c*=1.-.6*smoothstep(.24,.27,ex)*(1.-smoothstep(.30,.33,ex));
  }
  vec4 rp=rope(ro,rd,px);c=mix(c,rp.rgb,rp.a);
  c=aces(c*1.10);c=pow(c,vec3(.4545));c=mix(c,c*c*(3.-2.*c),.35);c=mix(c,vec3(1.,.90,.74),clamp(glow,0.,.92));
  c+=(h1(gl_FragCoord.xy)-.5)/255.*1.6;o=vec4(c,1.);
}`;
/** 跳ねた水滴。生まれた時刻からの放物線なので、巻き戻しても同じ形になる */
const DV = `#version 300 es
precision highp float;
in vec4 a;uniform vec2 pp,res,pit;uniform float f;uniform vec3 ro;uniform vec4 sw[8];out float al;
float h(float x){return fract(sin(x*91.345+a.y*47.853)*47453.5453);}
void main(){
  int i=int(a.x);vec4 q=sw[i];bool kick=a.w>.5;float ph=(kick?q.y*${fl(SLOW)}:q.y)+a.z,cy=floor(ph),ag=fract(ph)*(kick?1.02:${fl(1.02 * SLOW)}),r1=h(cy+1.),r2=h(cy*1.7+2.),r3=h(cy*2.3+3.),r4=h(cy*3.1+5.);
  float s0=q.x-ag*2.1,sd=a.z<.5?1.:-1.;vec3 b=kick?vec3(s0-1.9+(r1-.5)*.35,(r2-.5)*.34,.02):vec3(s0+.46+(r1-.5)*.30,sd*(.28+(r2-.5)*.20),.02);
  vec3 v=kick?vec3(.9+r1*.8,(r3-.5)*1.3,1.3+r4*2.6):vec3(1.2+r1*1.3,(r3-.5)*2.0,1.0+r4*2.6);vec3 W=b+v*ag+vec3(0.,0.,-4.9*ag*ag);W.y+=(3.5-a.x)*2.5;
  vec3 d=W-ro;float cz=dot(d,vec3(0.,-pit.x,-pit.y)),cyy=dot(d,vec3(0.,-pit.y,pit.x));vec2 S=pp+f*vec2(d.x,cyy)/cz;gl_Position=vec4(S/res*2.-1.,0.,1.);
  al=(W.z>0.&&q.w>0.&&q.x>8.5&&q.x<49.38)?(.35+.65*r2)*smoothstep(0.,.05,ag):0.;gl_PointSize=al>0.?clamp(f/cz*(.014+.034*r3*r3),1.4,10.):0.;
}`;
const DF = `#version 300 es
precision mediump float;in float al;out vec4 o;void main(){vec2 p=gl_PointCoord-.5;float a=1.-smoothstep(.22,.5,length(p));vec3 c=mix(vec3(.62,.74,.80),vec3(1.,.95,.88),smoothstep(.2,-.3,p.y));o=vec4(c*a*al,a*al);}`;

/** カメラ。ページ側の目盛りも同じ位置に置けるよう、計算を分けておく */
export class Lens {
  /** (x, y) を画面の (sx, sy) に置き、そこでの1mが scale px になる位置から、pitch で見下ろす */
  aim({ x, y, sx, sy, scale, dist, pitch }) { const c = Math.cos(pitch), s = Math.sin(pitch); this.v = { sx, sy, f: scale * dist, ro: [x, y + dist * c, dist * s], c, s }; }
  /** メートル → 画面px */
  at(x, y, z = 0) { const { sx, sy, f, ro, c, s } = this.v, dx = x - ro[0], dy = y - ro[1], dz = z - ro[2], cz = -dy * c - dz * s; return [sx + f * dx / cz, sy - f * (-dy * s + dz * c) / cz]; }
}

export class Pool {
  constructor(canvas, water, ready) {
    const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'low-power' }); if (!gl) throw new Error('webgl2');
    const sh = (k, s) => { const x = gl.createShader(k); gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(x)); return x; };
    const make = (v, s, names, attr) => { const p = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, v)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, s)); gl.bindAttribLocation(p, 0, attr); gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p)); return { p, u: Object.fromEntries(names.map((k) => [k, gl.getUniformLocation(p, k)])) }; };
    const buf = (d) => { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(d), gl.STATIC_DRAW); return b; };
    this.sea = make(VS, FS, ['pp', 'f', 't', 'ro', 'pit', 'sw', 'cap', 'mk', 'ma', 'jt', 'skin', 'suit'], 'p'); this.drop = make(DV, DF, ['pp', 'res', 'pit', 'f', 'ro', 'sw'], 'a');
    this.tri = buf([-1, -1, 3, -1, -1, 3]); const d = []; for (let i = 0; i < 8; i++) for (let j = 0; j < 150; j++) d.push(i, j + 1, j % 5 < 3 ? (j % 2) * .5 + ((j * .618) % 1) * .10 / SLOW : (j * .618) % 1, j % 5 < 3 ? 0 : 1); this.drops = buf(d); this.count = d.length / 4;
    gl.enableVertexAttribArray(0); Object.assign(this, { gl, canvas, ok: false, q: 1, sw: new Float32Array(32) });
    gl.useProgram(this.sea.p); const caps = [[.03, .05, .09], [.62, .65, .68], [.03, .05, .09], [.72, .74, .76], [.03, .05, .09], [.62, .65, .68], [.03, .05, .09], [.62, .65, .68]]; gl.uniform3fv(this.sea.u.cap, new Float32Array(caps.flat()));
    const skin = [[.46, .25, .16], [.30, .155, .095], [.50, .28, .185], [.44, .235, .15], [.40, .21, .13], [.50, .29, .19], [.17, .085, .052], [.46, .25, .16]], suit = [[.012, .016, .030], [.012, .035, .12], [.012, .016, .030], [.13, .012, .018], [.012, .016, .030], [.012, .035, .12], [.012, .016, .030], [.012, .016, .030]];
    gl.uniform3fv(this.sea.u.skin, new Float32Array(skin.flat())); gl.uniform3fv(this.sea.u.suit, new Float32Array(suit.flat())); this.jt = new Float32Array(JOINTS * 3 * 8);
    const im = new Image(); im.onload = () => { waterTexture(gl, im); this.ok = true; ready(); }; im.src = water; this.im = im;
  }
  resize() {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight, d = Math.min(devicePixelRatio || 1, 1.5, Math.sqrt(1.6e6 / Math.max(1, w * h))) * this.q, W = Math.round(w * d), H = Math.round(h * d);
    if (W !== this.canvas.width || H !== this.canvas.height) { this.canvas.width = W; this.canvas.height = H; } Object.assign(this, { w, h, d });
  }
  /** swimmers[i] は (i+1)レーン。s = 泳いだ距離、on = 0..1、rest = 泳ぎ終えてからの 0..1。marks = [[距離, 濃さ] ×4] */
  draw({ t, v, swimmers, marks }) {
    if (!this.ok || !this.w) return; const { gl, d, h } = this, set = (u) => { gl.uniform2f(u.pp, v.sx * d, (h - v.sy) * d); gl.uniform1f(u.f, v.f * d); gl.uniform3fv(u.ro, v.ro); gl.uniform2f(u.pit, v.c, v.s); gl.uniform4fv(u.sw, this.sw); };
    swimmers.forEach((q, i) => {
      // 指先が50mちょうどで壁に着くよう、頭は最後に少しずつ手前へ。腕は止まって見ている間も、ゆっくり回り続ける
      const x = q.s - .56 * smooth(ramp(q.s, 43, 50)), rest = q.rest ?? 0, ph = phase(q.s, i, t);
      this.sw.set([x, ph, rest, q.on], i * 4); pose(this.jt, i * JOINTS * 3, { ph, hold: smooth(ramp(q.s, 48.7, 49.95)), rest, ...surface(q.s) });
    }); gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.disable(gl.BLEND); gl.useProgram(this.sea.p); gl.bindBuffer(gl.ARRAY_BUFFER, this.tri); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0); set(this.sea.u); gl.uniform1f(this.sea.u.t, t); gl.uniform3fv(this.sea.u.jt, this.jt); gl.uniform4fv(this.sea.u.mk, marks.map((m) => m[0])); gl.uniform4fv(this.sea.u.ma, marks.map((m) => m[1])); gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.useProgram(this.drop.p); gl.bindBuffer(gl.ARRAY_BUFFER, this.drops); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0); set(this.drop.u); gl.uniform2f(this.drop.u.res, this.canvas.width, this.canvas.height); gl.drawArrays(gl.POINTS, 0, this.count);
  }
  destroy() { release(this, [this.sea.p, this.drop.p], [this.tri, this.drops]); }
}
