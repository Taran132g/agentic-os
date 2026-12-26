// WebGL2 drawing for the plaster mask. Draws one frame when asked; it never runs a loop of its own.
import { MASK_VERTEX, MASK_FRAGMENT, SPOT_VERTEX, SPOT_FRAGMENT } from "./shaders.js";
import { attribute, compile, createShadow, fitCanvas, indexBuffer, openGl, shape, startFrame, turnMatrix, viewMatrix } from "./gl.js";

export function createRenderer(canvas, mesh) {
  const gl = openGl(canvas);
  if (!gl) return null;
  let parts = null, spots = { vao: null, count: 0 }, spotList = [], view = null, turn = null, onRestored = null;

  function build() {
    const mask = compile(gl, MASK_VERTEX, MASK_FRAGMENT), spot = compile(gl, SPOT_VERTEX, SPOT_FRAGMENT);
    const maskShape = shape(gl, () => {
      attribute(gl, mask, "aPosition", mesh.positions, 3); attribute(gl, mask, "aNormal", mesh.normals, 3);
      attribute(gl, mask, "aWeightsA", mesh.weightsA, 3); attribute(gl, mask, "aWeightsB", mesh.weightsB, 3); attribute(gl, mask, "aCavity", mesh.cavity, 1);
      indexBuffer(gl, mesh.indices);
    });
    parts = { mask, spot, maskShape, drawShadow: createShadow(gl) };
  }

  function uploadSpots() {
    if (spots.vao) gl.deleteVertexArray(spots.vao);
    const flat = pick => new Float32Array(spotList.flatMap(pick));
    spots = { count: spotList.length, vao: spotList.length ? shape(gl, () => {
      attribute(gl, parts.spot, "aPosition", flat(s => s.point), 3); attribute(gl, parts.spot, "aNormal", flat(s => s.normal), 3);
      attribute(gl, parts.spot, "aSize", flat(s => [s.mm]), 1);
    }) : null };
  }

  function drawMask(look) {
    const { mask, maskShape } = parts;
    gl.useProgram(mask.program);
    gl.uniformMatrix4fv(mask.at("uView"), false, view);
    gl.uniformMatrix3fv(mask.at("uTurn"), false, turn);
    gl.uniform2f(mask.at("uWidth"), look.width[0], look.width[1]);
    gl.uniform3fv(mask.at("uFill"), look.fill.flat());
    for (const [name, key] of [["uSeen", "seen"], ["uGloss", "gloss"], ["uGrain", "grain"], ["uPicked", "picked"]]) gl.uniform1fv(mask.at(name), look[key]);
    gl.uniform1f(mask.at("uShowFill"), look.showFill);
    gl.uniform1f(mask.at("uContours"), look.contours);
    gl.uniform3fv(mask.at("uPlaster"), look.colors.plaster);
    gl.uniform3fv(mask.at("uInk"), look.colors.ink);
    gl.bindVertexArray(maskShape);
    gl.drawElements(gl.TRIANGLES, mesh.indices.length, gl.UNSIGNED_SHORT, 0);
  }

  function drawSpots(look) {
    if (!spots.count) return;
    const { spot } = parts;
    gl.useProgram(spot.program);
    gl.uniformMatrix4fv(spot.at("uView"), false, view);
    gl.uniformMatrix3fv(spot.at("uTurn"), false, turn);
    gl.uniform1f(spot.at("uPixelsPerCm"), canvas.height / (2 * look.frame[0]));
    gl.uniform3fv(spot.at("uColor"), look.colors.spot);
    gl.uniform3fv(spot.at("uRing"), look.colors.plaster);
    gl.uniform1f(spot.at("uAlpha"), look.spotAlpha);
    gl.depthMask(false);
    gl.bindVertexArray(spots.vao);
    gl.drawArrays(gl.POINTS, 0, spots.count);
    gl.depthMask(true);
  }

  build();
  canvas.addEventListener("webglcontextlost", e => e.preventDefault());
  canvas.addEventListener("webglcontextrestored", () => {
    spots = { vao: null, count: 0 };
    build(); uploadSpots(); onRestored?.();
  });

  return {
    /** The canvas is shared between renders of the page, so only the latest caller is told to redraw. */
    onRestore(redraw) { onRestored = redraw; },
    setSpots(list) { spotList = list; if (!gl.isContextLost()) uploadSpots(); },
    resize: (width, height) => fitCanvas(canvas, width, height),
    draw(look) {
      if (gl.isContextLost() || !canvas.width || !canvas.height) return;
      turn = turnMatrix(look.yaw);
      view = viewMatrix(turn, canvas.width / canvas.height, look.frame);
      startFrame(gl);
      parts.drawShadow(look.yaw);
      drawMask(look);
      drawSpots(look);
    },
    /** Where a point on the mask is on screen, as shares of the canvas (0 to 1), and how far it is from the viewer. */
    project([x, y, z]) {
      if (!view) return null;
      const at = row => view[row] * x + view[4 + row] * y + view[8 + row] * z + view[12 + row];
      const w = at(3);
      return { x: (at(0) / w + 1) / 2, y: (1 - at(1) / w) / 2, depth: w };
    },
    /** How directly a direction on the mask faces the viewer: 1 straight on, below 0 turned away. */
    facing([x, y, z]) { return turn ? turn[2] * x + turn[5] * y + turn[8] * z : 0; },
  };
}
