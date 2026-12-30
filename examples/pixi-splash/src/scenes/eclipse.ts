import { screenShader, type Scene } from '../scene';

const eclipse: Scene = (stage) =>
  screenShader(
    stage,
    `
  float mist(vec2 p){
    float sum=0., amp=.52;
    for(int i=0;i<5;i++){
      sum+=amp*noise(p);
      p=mat2(1.61,-1.3,1.3,1.61)*p+1.73;
      amp*=.48;
    }
    return sum;
  }
  float sky(vec2 p,float count){
    vec2 id=floor(p*count);
    vec2 point=fract(p*count)-vec2(.1+.8*hash(id),.1+.8*hash(id.yx+1.));
    float b=hash(id+39.);
    return smoothstep(.89,1.,b)*exp(-length(point)*48.)*(.9+.26*sin(b*320.+time));
  }
  void main(){
    vec2 pos=(uv-vec2(.5,.478))*vec2(aspect,1.) - uPointer*.014;
    float intro = exp(-2.4*time);
    float zoom=1.+.05*intro + .9*leaving*leaving;
    vec2 p = pos / (min(1.,aspect*1.26)*zoom);
    float r = length(p);
    vec2 unit = p/max(r,.00001);
    float a = atan(p.y,p.x);
    float radius=.295;
    float d = r-radius;
    float drift = time*.036;
    float phi = -2.56+drift + .29*progress-.47*intro+uPointer.x*.32;
    vec2 light = vec2(cos(phi),sin(phi));
    vec2 flare = p - radius*light;
    float f=length(flare);
    float g=length(p+radius*light);
    vec3 amber=vec3(1.,.49,.19);
    vec3 cream=vec3(1.,.83,.57);
    vec2 st=p+uPointer*.006;
    float cloud=mist(st*vec2(3.,5.)+vec2(.5,drift*.16));
    float dust=mist(st*7.+3.1*cloud+1.);
    float stars=sky(st,23.)+sky(st+33.,53.)*.68+sky(st,94.)*.5;
    vec3 c=vec3(.012,.018,.044) + vec3(.135,.181,.26)*pow(dust+.1,3.);
    c+=.26*vec3(.51,.188,.054)*pow(cloud+.14,4.);
    c+=stars*vec3(1.,.91,.78);
    float above=max(0.,d);
    float flame=mist(unit*42.+drift*2.+above*18.);
    float strand=mist(unit*168.+drift*3.+above*8.);
    float thin=noise(unit*600.+drift*5.+above*3.);
    float plume=noise(7.*unit+drift+above*.71);
    float stream=(.16+flame*.9+strand*.77+.2*thin)*(.5+plume*1.42);
    float halo=(.82+.27*sin(a*5.+drift)+.2*sin(a*9.-drift));
    float corona=.12*exp(-above*6.)+.41*exp(-above*21.)+.38*exp(-above*95.);
    c+=amber*stream*corona*(.17+halo*.87);
    c+=cream*.42*pow(max(.001,stream*.66),2.)*exp(-above*13.);
    c+=amber*exp(-abs(d-.014*pow(flame,3.))*460.)*(.38+1.27*strand);
    c+=cream*exp(-abs(d-.0015)*510.)*1.55;
    vec3 shadow=mix(vec3(.012,.014,.027),vec3(.12,.093,.091),pow(min(1.,r/radius),7.));
    shadow+=vec3(.07,.04,.018)*pow(max(0.,dot(unit,light)),3.)*pow(min(1.,r/radius),2.);
    c=mix(shadow,c,smoothstep(-.002,.0005,d));
    c+=cream*(.98*exp(-abs(d)*740.)+.026*exp(-abs(d)*43.));
    float pulse=1.+.14*sin(time*1.71)+.19*progress+leaving*3.;
    c+=pulse*amber*(.42*exp(-f*7.)+1.85*exp(-f*37.)+.58*exp(-g*41.));
    c+=pulse*cream*(3.8*exp(-f*107.)+.48*exp(-abs(flare.y)*595.-f*5.));
    c+=vec3(.44,.13,.035)*exp(-abs(flare.y)*137.-f*2.8);
    c+=cream*exp(-abs(dot(flare,vec2(.72,-.69)))*371.-f*21.);
    c+=cream*(.63*exp(-abs(flare.x)*430.-f*26.)+1.8*exp(-abs(d)*320.-g*37.));
    c+=vec3(.19,.055,.014)*exp(-abs(length(p+.51*light)-.042)*370.-g*6.);
    c=1.-exp(-c*1.34);
    c+=.019*(hash(gl_FragCoord.xy)-.5);
    outColor=vec4(c,1.);
  }
`
  );
export default eclipse;
