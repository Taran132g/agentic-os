// WebGL2 helpers shared by the plaster mask and the portrait: programs, buffers, the camera, and the shadow on the wall.
import { SHADOW_VERTEX, SHADOW_FRAGMENT } from "./shaders.js";

const CAMERA_CM = 46, TILT = 0.05;
const NEAR = 20, FAR = 80, MAX_PIXEL_RATIO = 2;

export const openGl = canvas => canvas.getContext("webgl2", { alpha: true, antialias: true, premultipliedAlpha: true });

export function compile(gl, vertex, fragment) {
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(shader));
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(gl.getProgramInfoLog(program));
  const uniforms = new Map();
  const at = name => { if (!uniforms.has(name)) uniforms.set(name, gl.getUniformLocation(program, name)); return uniforms.get(name); };
  return { program, at };
}

export function attribute(gl, { program }, name, data, size) {
  const buffer = gl.createBuffer(), slot = gl.getAttribLocation(program, name);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
  if (slot < 0) return;
  gl.enableVertexAttribArray(slot);
  gl.vertexAttribPointer(slot, size, gl.FLOAT, false, 0, 0);
}

export function shape(gl, build) {
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  build();
  gl.bindVertexArray(null);
  return vao;
}

/** Turn about the vertical axis plus a slight fixed tilt, as a column-major 3x3. */
export function turnMatrix(yaw) {
  const [c, s, ct, st] = [Math.cos(yaw), Math.sin(yaw), Math.cos(TILT), Math.sin(TILT)];
  return [c, st * s, -ct * s, 0, ct, st, s, -st * c, ct * c];
}

/** `frame` is [half the height shown in cm, the height on the face at the middle of the view]. */
export function viewMatrix(turn, aspect, [halfHeight, middle]) {
  const f = CAMERA_CM / halfHeight, a = (FAR + NEAR) / (NEAR - FAR), b = 2 * FAR * NEAR / (NEAR - FAR);
  const move = [0, 1, 2].map(row => -turn[3 + row] * middle);
  const columns = [turn.slice(0, 3), turn.slice(3, 6), turn.slice(6, 9), move];
  return columns.flatMap((col, i) => {
    const z = col[2] - (i === 3 ? CAMERA_CM : 0);
    return [col[0] * f / aspect, col[1] * f, a * z + (i === 3 ? b : 0), -z];
  });
}

export function indexBuffer(gl, indices) {
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
}

/** Match the drawing buffer to the element's size on screen. */
export function fitCanvas(canvas, width, height) {
  const ratio = Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO), w = Math.round(width * ratio), hgt = Math.round(height * ratio);
  if (canvas.width !== w || canvas.height !== hgt) { canvas.width = w; canvas.height = hgt; }
}

/** Clear the canvas and turn on the blending every pass here expects (colors already multiplied by their alpha). */
export function startFrame(gl) {
  gl.viewport(0, 0, gl.canvas.width, gl.canvas.height);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
}

/** Returns a function that draws the soft shadow behind a mask turned by `yaw`. */
export function createShadow(gl) {
  const shadow = compile(gl, SHADOW_VERTEX, SHADOW_FRAGMENT);
  const corners = shape(gl, () => attribute(gl, shadow, "aCorner", new Float32Array([-1, -1, 3, -1, -1, 3]), 2));
  return yaw => {
    const { width, height } = gl.canvas;
    gl.disable(gl.DEPTH_TEST);
    gl.useProgram(shadow.program);
    gl.uniform2f(shadow.at("uCenter"), 0.07 + 0.05 * Math.sin(yaw), -0.09);
    gl.uniform2f(shadow.at("uRadius"), 0.72 * height / width * (0.82 + 0.18 * Math.cos(yaw)), 0.86);
    gl.bindVertexArray(corners);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.enable(gl.DEPTH_TEST);
  };
}
