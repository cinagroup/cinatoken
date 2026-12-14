/* Copyright (C) 2023-2026 CinaGroup. SPDX-License-Identifier: AGPL-3.0-or-later */

// The mesh uses the brand artwork's 256-unit coordinate system. Satellites
// and their orbits share the same depth buffer as the mark.
export const vertexShader = `#version 300 es
precision highp float;
layout(location=0) in vec3 position;
layout(location=1) in vec3 normal;
layout(location=2) in float occlusion;
uniform vec3 angles;
uniform vec4 placement;
uniform bool orbit;
out vec3 world, direction;
out float ao;

mat2 turn(float a) {
  return mat2(cos(a), sin(a), -sin(a), cos(a));
}
vec3 rotate(vec3 v) {
  v.yz = turn(angles.x) * v.yz;
  v.zx = turn(angles.y) * v.zx;
  v.xy = turn(angles.z) * v.xy;
  return v;
}
void main() {
  world = rotate(position * placement.w) + placement.xyz;
  direction = orbit ? normal : rotate(normal);
  ao = occlusion;
  gl_Position = vec4((world.xy + vec2(0., 3.)) / vec2(175., 122.), -world.z / 340., 1.);
}`

export const fragmentShader = `#version 300 es
precision highp float;
in vec3 world, direction;
in float ao;
out vec4 color;
uniform float time;
uniform bool orbit;
uniform bool satellite;

float band(float x, float center, float radius, float blur) {
  return 1. - smoothstep(radius - blur, radius + blur, abs(x - center));
}

// Long softbox reflections and dark flags, evaluated in reflection space.
vec3 studio(vec3 r, float w, float shift) {
  float left = smoothstep(-.12, .46, -r.x);
  float front = smoothstep(-.25, .5, r.z);
  float h = r.y - .22 * r.x + shift;
  float a = .025 + .35*smoothstep(.02,.88,h) + .27*smoothstep(.56,1.,-h);
  a += .61*band(h,.58,.205,.12+w*.13)*(.65+.35*front);
  a += .26*band(h,.77,.022,.012+w*.06);
  a += .51*band(h,-.62,.145,.06+w*.18)*(.42+.58*left);
  a += .38*band(h,-.455,.016,.01+w*.06);
  a += .34*band(h,.013,.128,.13+w*.1)*left;
  a *= 1.-.88*smoothstep(.28,.57,r.x)*band(r.y,.04,.59,.05+w*.18);
  a += .9*band(r.x+.18*r.y,-.72,.116,.018+w*.14)*front;
  a += .56*band(r.x+.18*r.y,-.51,.018,.01+w*.048)*front;
  a += .82*band(r.x+.21*r.y,.73,.036,.014+w*.084)*front;
  a += .71*band(r.x-.11*r.y,.49,.08,.025+w*.065)*(1.-front);
  a += .42*band(r.z+.3*r.x,.08,.013,.006+w*.026)*left;
  a += .38*band(r.z,-.91,.045,.015+w*.045);
  return vec3(a) * mix(vec3(1.01,.983,.952), vec3(.924,.962,1.02), clamp(.54+h*.27-r.x*.2,0.,1.));
}

void main() {
  float phase = time * .52359878;
  if (orbit) {
    // The strip carries signed edge distance, phase and half-width.
    float v = .56 + .34*cos(direction.y*3.+phase) + .1*cos(direction.y*6.);
    float aa = max(fwidth(direction.x), .01);
    float width = direction.z / 1.55;
    float alpha = min(1., 2.*width/aa) * (1.-smoothstep(max(.0,width-aa*.52),width+aa*.62,abs(direction.x)));
    color = vec4(vec3(.59), (.35+.6*v)*alpha);
    return;
  }
  vec3 n = normalize(direction);
  vec3 eye = normalize(vec3(world.xy*.00085, -1.));
  float rim = 1.-clamp(dot(-eye,n),0.,1.);
  vec3 r = reflect(eye,n);
  float a = .28*sin(phase+.8);
  r.xz = mat2(cos(a),sin(a),-sin(a),cos(a)) * r.xz;
  vec3 env = studio(r, satellite ? .23 : .83, sin(phase+.27)*.143 + world.y*.00095);
  vec3 key = vec3(.91,.958,1.)*max(.0,dot(n,normalize(vec3(-.6,.9,.55))));
  float satin = .046+.092*smoothstep(-.8,.75,n.y)+.055*smoothstep(-.7,.6,-n.x);
  vec3 c = (env*.64+satin+key*.123)*pow(ao,1.9);
  c += .18*pow(rim,3.)+.34*pow(rim,7.);
  c = min(c,vec3(.74)) + .26*(1.-exp(-max(c-.74,vec3(0.))*3.85));
  color = vec4(c,1.);
}`
