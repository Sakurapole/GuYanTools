import { screenShader, type Scene } from '../scene';

// Interference bands are sampled at different angles for the red, green and blue wavelengths.
const prism: Scene = (stage) =>
  screenShader(
    stage,
    `
  mat2 rot(float a) { return mat2(cos(a),-sin(a),sin(a),cos(a)); }
  float flash(float v, float width) { return exp(-v*v/(width*width)); }
  vec3 studio(float r, float a) {
    float b = r + .29*sin(a*2.+time*.34)+.14*cos(r*2.-a);
    vec3 c = mix(vec3(.096,.19,.51),vec3(.56,.86,1.07),.5+.5*sin(b*2.2));
    c = mix(c,vec3(.96,.68,1.06),.5+.5*sin(b*2.7+1.35*a));
    c = mix(c,vec3(.17,.26,.87),.68*pow(abs(sin(b*1.8-a)),4.));
    c = mix(c,vec3(.01,.08,.27),.92*flash(sin(b*1.73+a*.5),.102));
    c += vec3(.21,.46,.74)*flash(sin(2.8*b-a),.35);
    c += vec3(.66,.58,.52)*flash(sin(2.6*b+a),.12);
    c += vec3(.83,.83,.84)*flash(sin(1.42*b),.048);
    return c;
  }
  vec3 band(vec3 base,vec2 p,float tilt,float ratio,float radius,float seed) {
    vec2 q=rot(tilt)*p;
    q.y/=ratio;
    float a=atan(q.y,q.x);
    float w=sin(2.*a+time*.51+seed);
    float thickness=.29+.13*w+.036*sin(3.*a+seed-time*.26);
    float arc=length(q)/radius-1.+.071*sin(3.*a+seed+time*.28)+.028*cos(5.*a-time*.4);
    float v=arc/thickness;
    float edge=abs(v);
    float aa=clamp(fwidth(edge)*.65,.001,.045);
    if (edge>1.+aa) return base;
    float face=sqrt(max(0.,1.-v*v));
    float lens=.83*v+.18*asin(clamp(v,-1.,1.))+.42*cos(a*2.+seed+v+.3*time);
    float uv=lens + .67*sin(a+seed)+.28*cos(3.*a+time*.11)+seed;
    float shift=.026+.032*(1.-face)+.01*w;
    vec3 glass=vec3(studio(uv-shift,a).r,studio(uv,a).g,studio(uv+shift,a).b);
    glass=mix(glass,base,.37*face);
    glass=mix(glass,vec3(.94,.99,1.),.74*flash(v+.84,.036)+.65*flash(v-.79,.014));
    glass+=vec3(.22,.24,.27)*flash(sin(uv*6.8+a),.072);
    float cut=smoothstep(.9,.99,edge);
    glass=mix(glass,vec3(.15,.23,.65),cut*.6);
    glass+=vec3(.85,.89,.93)*flash(edge-.972,.016);
    return mix(base,glass,1.-smoothstep(1.-aa,1.+aa,edge));
  }
  void main(){
    bool small=aspect<=1.;
    vec2 center=small?vec2(.5,.538):vec2(.725,.5);
    vec2 p=(uv-center)*vec2(aspect,1.);
    float t=time*.32;
    vec2 point=uPointer*vec2(.053,.047);
    p-=point;
    p.y+=.016*sin(time*.75);
    p/= (small? min(.59,aspect*.83) : min(.8,aspect*.423)) *
         (.94+.06*progress+.18*leaving*leaving);
    vec3 c=mix(vec3(.98,.985,1.),vec3(.8,.87,1.),uv.x*.6+uv.y*.3);
    c+=vec3(.04,.06,.09)*exp(-length(p)*2.);
    c-=vec3(.15,.115,.056)*exp(-dot(p*vec2(2.35,11.)-vec2(0,5.16),p*vec2(2.35,11.)-vec2(0,5.16)));
    c+=vec3(.047,.052,.06)*sin(4.*p.x+3.*p.y+t);
    float sway=sin(.64*t+uPointer.x*.8)*.26;
    p=rot(.08*sway-.42*exp(-time*2.)-.8*leaving)*p;
    c=band(c,p+vec2(.045,-.009),1.06+sway,.61+.09*cos(t),.409,.9);
    c=band(c,p-vec2(.019,.005),-.19+sway,.59+.11*sin(t),.434,2.4);
    c=band(c,p-vec2(.007,-.016),-.88-.35*sway,.71+.12*cos(t),.389,4.2);
    c+=(hash(gl_FragCoord.xy)-.5)*.012;
    outColor=vec4(c,1.);
  }
`
  );

export default prism;
