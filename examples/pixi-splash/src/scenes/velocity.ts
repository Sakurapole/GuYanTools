import { screenShader, type Scene } from '../scene';

const velocity: Scene = (stage) =>
  screenShader(
    stage,
    `
  const vec3 cyan = vec3(.004,.37,1.0);
  const vec3 ember = vec3(1.,.054,.016);
  const vec3 lilac = vec3(.54,.085,1.);
  float glow(float d,float width){
    return width/(width+abs(d));
  }

  // The same vanishing point, bend and camera roll are used on both sides of the highway.
  vec3 skyline(vec3 sky,vec2 p,float layer) {
    float repeat=23.-layer*6.1;
    float sx=p.x*repeat+layer*85.+uPointer.x*.13*layer;
    float id=floor(sx);
    float x=fract(sx);
    float seed=hash(vec2(id,layer));
    float h=(.38+seed*seed)*(.065+.3*abs((id+.5-layer*85.)/repeat))*layer;
    float edge=min(x,1.-x);
    float roof=h*(1.-.07*step(edge,.16));
    if (seed>.45 && p.y>roof && x>.48 && x<.52 && p.y<h*1.23) return vec3(.08,.12,.3);
    if (p.y>roof || edge<.019) return sky;
    vec3 a=mix(cyan,ember,step(.57,hash(vec2(id*.27,layer))));
    vec2 grid=vec2(x*mix(10.,17.,seed),p.y*(140.+30.*seed));
    float lit=hash(floor(grid)+id*6.7);
    float window=step(.47,lit)*step(.35,fract(grid.x))*step(.58,fract(grid.y));
    vec3 wall=vec3(.009,.011,.044)+.02*a;
    wall+=.47*window*pow(lit,2.)*mix(a,vec3(.53,.77,1.),seed);
    wall+=step(.74,seed)*a*(.4*exp(-edge*42.)+.43*step(.992,p.y/h));
    wall+=a*.18*exp(-abs(x-.34)*91.)*step(.76,seed);
    return mix(sky,wall,layer*.48+.19);
  }

  vec3 trails(float x,float d,float speed) {
    float z=d+.026;
    float curve=.185*sin(12.*d+time*.43)*exp(-5.*d)-.028*sin(time*.43);
    float bend=d*(curve*5.+uPointer.x*.86);
    float u=(x-bend)/z;
    float side=sign(u);
    float q=abs(u);
    vec3 streak=vec3(0.);
    for(int n=0;n<13;n++) {
      float i=float(n);
      float seed=hash(vec2(i,side));
      float pos=1.24+i*.31+seed*.53;
      float dist=abs(q-pos);
      float motion=fract(seed*9.+speed*(.68+seed*.55)+.059/z);
      float length=.19+.75*seed;
      float lane=smoothstep(.0,.058,motion)*(1.-smoothstep(length-.095,length,motion));
      float hot=exp(-abs(motion-.058)*53.);
      float width=.008+seed*seed*.043;
      float strength = .09+lane*(.37+seed*.77)+hot*.55;
      vec3 color=x<0. ? mix(cyan,lilac,step(.75,seed)*.36)
                      : mix(ember,vec3(1.,.29,.015),step(.76,seed));
      color=mix(color,vec3(.12,.87,1.),step(.84,seed)*step(x,0.));
      color=mix(color,vec3(1.,.03,.24),step(.84,seed)*step(0.,x));
      float line=glow(dist,width);
      streak+=color*strength*(line*.76+line*line*2.8);
      streak+=mix(color,vec3(1.),.69)*strength*exp(-dist*2.25/width)*3.5;
      streak+=color*hot*exp(-dist*12.)*1.5;
    }
    float marks=abs(fract(.064/z+speed)-.5);
    float lane=exp(-abs(q-.88)*95.)*(1.-smoothstep(.22,.29,marks));
    streak+=vec3(.32,.5,.69)*lane;
    streak+=mix(cyan,ember,step(.0,x))*.12*exp(-abs(q-1.29)*4.);
    return streak*smoothstep(.24,1.,q);
  }
  void main(){
    float speed=time*.79+progress*.28+leaving*leaving*4.;
    vec2 p=(uv-vec2(.5,.554))*vec2(aspect,1.);
    p.x-=sin(time*.43)*.036+uPointer.x*.025;
    p.y+=p.x*(.039*sin(time*.57)+uPointer.y*.041);
    p/=1.+leaving*1.4;
    float r=length(p);
    float side=smoothstep(-.28,.27,p.x);
    vec3 neon=mix(cyan,ember,side);
    vec3 c=vec3(.005,.01,.053);
    if(p.y<.025) {
      vec2 sky=vec2(p.x,-p.y);
      float clouds=noise(p*vec2(5.,11.))*.7+noise(p*vec2(11.,26.))*.3;
      c+=mix(vec3(.017,.028,.108),vec3(.16,.02,.38),pow(clouds,2.))*exp(p.y*3.2);
      c+=vec3(.24,.068,.39)*exp(p.y*8.);
      c+=neon*.24*exp(p.y*9.-abs(p.x));
      c+=.53*vec3(.18,.16,.78)*exp(-abs(p.x)*1.8+p.y*7.);
      c+=.13*step(.998,hash(floor(uv*vec2(970.,750.))));
      c=skyline(c,sky,.6);
      c=skyline(c,sky+vec2(0.,.048),1.04);
      c=skyline(c,sky+vec2(0.,.11),1.42);
      float a=atan(-p.y,abs(p.x));
      float id=floor(a*181.);
      float seed=hash(vec2(id,step(.0,p.x)));
      float flash=fract(1.-log(r+.001)*.38+speed*.45+seed*3.);
      c+=neon*smoothstep(.6,.99,seed)*exp(-abs(fract(a*181.)-.5)*12.)*
          smoothstep(.2,.78,r)*step(.77,flash)*1.09;
    }
    if(p.y>-.005){
      float road=max(0.,p.y);
      float asphalt=hash(vec2(floor(p.x*1024.),floor(p.y*898.)));
      c=mix(c,vec3(.004,.006,.026)+.023*asphalt,smoothstep(-.005,.024,p.y));
      c+=trails(p.x,road,speed)*smoothstep(-.005,.016,p.y);
      c+=vec3(.2,.072,.37)*exp(-road*10.);
    }
    c+=neon*(.31*exp(-abs(p.y)*17.)+.89*exp(-abs(p.y)*138.));
    c+=vec3(.55,.57,1.)*(.26*exp(-r*4.)+2.87*exp(-r*29.)+.85*exp(-abs(p.y)*193.-r*5.));
    c+=vec3(.13,.19,.47)*exp(-abs(p.y)*26.-r*6.);
    c=1.-exp(-c*1.55);
    c+=.023*(hash(gl_FragCoord.xy)-.5);
    outColor=vec4(c,1.);
  }
`
  );
export default velocity;
