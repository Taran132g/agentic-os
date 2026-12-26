// GLSL for the mask, its shadow on the wall, and the red-spot markers. The portrait borrows the first two pieces.

export const WIDTH_AT = `// The eye corners are the ruler, so width only changes below them and toward the sides.
float widthAt(vec3 p) {
  float low = mix(uWidth.y, uWidth.x, smoothstep(-6.1, -2.9, p.y));
  float reach = (1.0 - smoothstep(-1.6, 2.4, p.y)) * smoothstep(1.6, 5.4, abs(p.x));
  return mix(1.0, low, reach);
}`;

export const NOISE = `float hash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float noise(vec3 x) {
  vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
}`;

export const MASK_VERTEX = `#version 300 es
in vec3 aPosition; in vec3 aNormal; in vec3 aWeightsA; in vec3 aWeightsB; in float aCavity;
uniform mat4 uView; uniform mat3 uTurn; uniform vec2 uWidth;  // cheek and jaw width, 1 = your usual
out vec3 vNormal; out vec3 vPoint; out vec3 vWeightsA; out vec3 vWeightsB; out float vCavity;

${WIDTH_AT}

void main() {
  vec3 p = aPosition;
  p.x *= widthAt(p);
  vPoint = p; vNormal = uTurn * aNormal; vWeightsA = aWeightsA; vWeightsB = aWeightsB; vCavity = aCavity;
  gl_Position = uView * vec4(p, 1.0);
}`;

export const MASK_FRAGMENT = `#version 300 es
precision highp float;
in vec3 vNormal; in vec3 vPoint; in vec3 vWeightsA; in vec3 vWeightsB; in float vCavity;
uniform vec3 uFill[6]; uniform float uSeen[6]; uniform float uGloss[6]; uniform float uGrain[6];
uniform float uPicked[6]; uniform float uShowFill; uniform float uContours;
uniform vec3 uPlaster; uniform vec3 uInk;
out vec4 color;

${NOISE}

void main() {
  float w[6] = float[6](vWeightsA.x, vWeightsA.y, vWeightsA.z, vWeightsB.x, vWeightsB.y, vWeightsB.z);
  int best = 0;
  for (int i = 1; i < 6; i++) if (w[i] > w[best]) best = i;
  float strength = w[best], soft = max(fwidth(strength), 1e-4);
  float inside = smoothstep(0.5 - soft, 0.5 + soft, strength);
  float edge = 1.0 - smoothstep(soft * 0.8, soft * 2.0, abs(strength - 0.5));

  vec3 n = normalize(vNormal);
  float grit = inside * uGrain[best];
  if (grit > 0.0) {
    vec3 q = vPoint * 9.0; float e = 0.35;
    vec3 slope = vec3(noise(q + vec3(e,0,0)), noise(q + vec3(0,e,0)), noise(q + vec3(0,0,e))) - noise(q);
    n = normalize(n - slope * grit * 1.1);
  }
  vec3 key = normalize(vec3(-0.5, 0.62, 0.72)), fillLight = normalize(vec3(0.75, 0.05, 0.6)), eye = vec3(0.0, 0.0, 1.0);
  float lit = 0.40 + 0.60 * max(0.0, dot(n, key) * 0.8 + 0.2) + 0.15 * max(0.0, dot(n, fillLight));
  lit *= 1.0 - 0.55 * smoothstep(0.02, 0.16, vCavity);
  lit += 0.05 * smoothstep(0.02, 0.10, -vCavity);
  lit = mix(lit, 1.0, 0.4 * inside * uShowFill);  // softer shading on colored skin, so the color matches the legend
  vec3 halfway = normalize(key + eye);
  float gloss = inside * uGloss[best];
  float shine = pow(max(0.0, dot(n, halfway)), mix(14.0, 70.0, gloss)) * mix(0.05, 0.75, gloss);

  float stripe = smoothstep(0.42, 0.5, abs(fract((vPoint.x + vPoint.y) * 1.6) - 0.5));
  vec3 unseen = mix(uPlaster, uInk, 0.10 + 0.22 * stripe);
  vec3 fill = mix(unseen, uFill[best], uSeen[best]);
  vec3 base = mix(uPlaster, fill, inside * uShowFill);
  float line = edge * mix(0.22, 1.0, uPicked[best]);
  base = mix(base, uPicked[best] > 0.5 ? vec3(1.0, 0.99, 0.95) : uInk, line * (1.0 - uContours));

  float level = vPoint.z * 2.0 + 0.4, thin = fwidth(level);
  float contour = (1.0 - smoothstep(thin * 0.6, thin * 1.5, abs(fract(level - 0.5) - 0.5))) * (1.0 - smoothstep(0.35, 0.8, thin));
  base = mix(base, uInk, contour * uContours * 0.62);

  color = vec4(min(base * lit + shine, 1.0), 1.0);
}`;

export const SPOT_VERTEX = `#version 300 es
in vec3 aPosition; in vec3 aNormal; in float aSize;
uniform mat4 uView; uniform mat3 uTurn; uniform float uPixelsPerCm;
out float vFacing; out float vPixels;
void main() {
  gl_Position = uView * vec4(aPosition + aNormal * 0.06, 1.0);
  gl_Position.z -= 0.014 * gl_Position.w;  // about half a cm nearer, so curved skin doesn't cut into the flat marker
  vFacing = (uTurn * aNormal).z;
  vPixels = max(aSize * 0.1 * uPixelsPerCm * 1.4, uPixelsPerCm * 0.24);
  gl_PointSize = vPixels + 3.0;
}`;

export const SPOT_FRAGMENT = `#version 300 es
precision highp float;
in float vFacing; in float vPixels;
uniform vec3 uColor; uniform vec3 uRing; uniform float uAlpha;
out vec4 color;
void main() {
  float d = length(gl_PointCoord - 0.5) * (vPixels + 3.0), r = vPixels * 0.5;
  float alpha = (1.0 - smoothstep(r + 0.2, r + 1.4, d)) * uAlpha * smoothstep(0.12, 0.35, vFacing);
  if (alpha < 0.01) discard;
  color = vec4(mix(uColor, uRing, smoothstep(r - 1.6, r - 0.4, d)) * alpha, alpha);
}`;

export const SHADOW_VERTEX = `#version 300 es
in vec2 aCorner; out vec2 vCorner;
void main() { vCorner = aCorner; gl_Position = vec4(aCorner, 0.999, 1.0); }`;

/** A soft shadow on the wall, down and to the right of the mask, away from the lamp. */
export const SHADOW_FRAGMENT = `#version 300 es
precision highp float;
in vec2 vCorner; uniform vec2 uCenter; uniform vec2 uRadius; out vec4 color;
void main() {
  float d = length((vCorner - uCenter) / uRadius);
  float alpha = 0.55 * (1.0 - smoothstep(0.55, 1.45, d));
  color = vec4(0.0, 0.0, 0.0, alpha);
}`;
