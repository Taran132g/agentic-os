// GLSL for the portrait: skin that changes from photo to photo, with the drawn features on top.
import { NOISE, WIDTH_AT } from "./shaders.js";

export const PORTRAIT_VERTEX = `#version 300 es
in vec3 aPosition; in vec3 aNormal; in vec3 aWeightsA; in vec3 aWeightsB; in float aCavity; in vec2 aFlat; in float aRim;
uniform mat4 uView; uniform mat3 uTurn; uniform vec2 uWidth;
out vec3 vNormal; out vec3 vPoint; out vec3 vWeightsA; out vec3 vWeightsB; out float vCavity; out vec2 vFlat; out float vRim;

${WIDTH_AT}

void main() {
  vec3 p = aPosition;
  p.x *= widthAt(p);
  vPoint = p; vNormal = uTurn * aNormal; vWeightsA = aWeightsA; vWeightsB = aWeightsB; vCavity = aCavity; vFlat = aFlat; vRim = aRim;
  gl_Position = uView * vec4(p, 1.0);
}`;

export const PORTRAIT_FRAGMENT = `#version 300 es
precision highp float; precision highp sampler2DArray;
in vec3 vNormal; in vec3 vPoint; in vec3 vWeightsA; in vec3 vWeightsB; in float vCavity; in vec2 vFlat; in float vRim;
uniform sampler2D uFeatures; uniform sampler2D uBeard; uniform sampler2DArray uSkin;
uniform vec3 uTone; uniform vec3 uRedStep; uniform vec3 uPlaster;
uniform vec3 uLayers;   // the photo before, the photo after, and how far between them
uniform float uAverage; uniform float uAverageLayer; uniform float uStrength; uniform float uBeardAmount; uniform float uGrain[6];
out vec4 color;

${NOISE}

// The grid is coarse (4 mm cells), so ease between cells instead of showing their straight edges.
vec3 skinAt(float layer) {
  float size = float(textureSize(uSkin, 0).x);
  vec2 at = vFlat * size - 0.5, cell = floor(at), f = at - cell;
  f = f * f * (3.0 - 2.0 * f);
  return texture(uSkin, vec3((cell + f + 0.5) / size, layer)).rgb;
}

void main() {
  vec3 skin = mix(mix(skinAt(uLayers.x), skinAt(uLayers.y), uLayers.z), skinAt(uAverageLayer), uAverage);
  vec4 feature = texture(uFeatures, vFlat), beard = texture(uBeard, vFlat) * uBeardAmount;
  float bare = (1.0 - feature.a) * (1.0 - vRim), open = bare * (1.0 - beard.a);

  float grain = dot(vWeightsA, vec3(uGrain[0], uGrain[1], uGrain[2])) + dot(vWeightsB, vec3(uGrain[3], uGrain[4], uGrain[5]));
  vec3 n = normalize(vNormal), q = vPoint * 9.0;
  float e = 0.35;
  vec3 slope = vec3(noise(q + vec3(e,0,0)), noise(q + vec3(0,e,0)), noise(q + vec3(0,0,e))) - noise(q);
  n = normalize(n - slope * grain * open);

  vec3 key = normalize(vec3(-0.5, 0.62, 0.72)), fillLight = normalize(vec3(0.75, 0.05, 0.6)), eye = vec3(0.0, 0.0, 1.0);
  float lit = 0.42 + 0.62 * max(0.0, dot(n, key) * 0.8 + 0.2) + 0.16 * max(0.0, dot(n, fillLight));
  lit *= 1.0 - 0.5 * smoothstep(0.02, 0.16, vCavity) * (1.0 - feature.a);
  lit += 0.05 * smoothstep(0.02, 0.10, -vCavity);
  vec3 light = mix(vec3(lit * 0.99, lit * 0.965, lit * 0.93), vec3(lit), vRim);  // shadows on skin stay warm

  vec3 base = uTone + uRedStep * min(skin.r * uStrength, 1.6);
  base = beard.rgb + base * (1.0 - beard.a);
  base = feature.rgb + base * (1.0 - feature.a);
  base = mix(base, uPlaster, vRim);

  float glance = pow(max(0.0, dot(n, normalize(key + eye))), 22.0);
  float shiny = (1.0 - exp(-1.4 * skin.g * uStrength)) * open;  // levels off, so strong shine still looks like skin
  vec3 gloss = vec3(1.0, 0.95, 0.88) * (glance * 0.07 * open + shiny * (0.14 + 0.03 * noise(vPoint * 7.5) + 0.22 * glance));
  color = vec4(min(base * light + gloss, 1.0), 1.0);
}`;

export const BLEMISH_VERTEX = `#version 300 es
in vec3 aPosition; in vec3 aNormal; in vec2 aSpot;  // size in mm, which photo it was in
uniform mat4 uView; uniform mat3 uTurn; uniform vec2 uWidth; uniform float uPixelsPerCm; uniform float uPhoto;
out float vAlpha; out float vPixels;

${WIDTH_AT}

void main() {
  vec3 p = aPosition + aNormal * 0.03;
  p.x *= widthAt(p);
  gl_Position = uView * vec4(p, 1.0);
  gl_Position.z -= 0.014 * gl_Position.w;
  vAlpha = smoothstep(0.3, 0.6, (uTurn * aNormal).z) * (1.0 - smoothstep(0.0, 0.85, abs(aSpot.y - uPhoto)));
  vPixels = max(aSpot.x, 1.0) * 0.1 * uPixelsPerCm;
  gl_PointSize = vPixels * 1.5 + 2.0;
}`;

export const BLEMISH_FRAGMENT = `#version 300 es
precision highp float;
in float vAlpha; in float vPixels;
uniform vec3 uColor; uniform float uAlpha;
out vec4 color;
void main() {
  float d = length(gl_PointCoord - 0.5) * (vPixels * 1.5 + 2.0), r = vPixels * 0.5;
  float alpha = (1.0 - smoothstep(r * 0.55, r * 1.35 + 0.6, d)) * vAlpha * uAlpha;
  if (alpha < 0.01) discard;
  color = vec4(uColor * alpha, alpha);
}`;
