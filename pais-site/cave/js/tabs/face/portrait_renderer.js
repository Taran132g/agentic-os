// WebGL2 drawing for the portrait: the measured face shape, painted features, and skin that blends between photos.
import { PORTRAIT_VERTEX, PORTRAIT_FRAGMENT, BLEMISH_VERTEX, BLEMISH_FRAGMENT } from "./portrait_shaders.js";
import { attribute, compile, createShadow, fitCanvas, indexBuffer, openGl, shape, startFrame, turnMatrix, viewMatrix } from "./gl.js";

const UNIT = { features: 0, beard: 1, skin: 2 };

/** A painted sheet as a texture, with smaller copies so it stays smooth when the face is small. */
function sheetTexture(gl, unit, canvas) {
  gl.activeTexture(gl.TEXTURE0 + unit);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  for (const side of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, side, gl.CLAMP_TO_EDGE);
}

function skinTexture(gl, { size, layers, data }) {
  gl.activeTexture(gl.TEXTURE0 + UNIT.skin);
  gl.bindTexture(gl.TEXTURE_2D_ARRAY, gl.createTexture());
  gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.RGBA8, size, size, layers, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
  for (const filter of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D_ARRAY, filter, gl.LINEAR);
  for (const side of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D_ARRAY, side, gl.CLAMP_TO_EDGE);
}

/** `paint` has the `features` and `beard` sheets; `skin` comes from `skinLayers`; `spots` is every red spot in every photo. */
export function createPortraitRenderer(canvas, { mesh, paint, skin, spots }) {
  const gl = openGl(canvas);
  if (!gl) return null;
  let parts = null, onRestored = null;

  function build() {
    const face = compile(gl, PORTRAIT_VERTEX, PORTRAIT_FRAGMENT), blemish = compile(gl, BLEMISH_VERTEX, BLEMISH_FRAGMENT);
    const faceShape = shape(gl, () => {
      const lists = [["aPosition", mesh.positions, 3], ["aNormal", mesh.normals, 3], ["aWeightsA", mesh.weightsA, 3], ["aWeightsB", mesh.weightsB, 3], ["aCavity", mesh.cavity, 1], ["aFlat", mesh.flat, 2], ["aRim", mesh.rim, 1]];
      for (const [name, data, size] of lists) attribute(gl, face, name, data, size);
      indexBuffer(gl, mesh.indices);
    });
    const list = pick => new Float32Array(spots.flatMap(pick));
    const blemishShape = shape(gl, () => {
      attribute(gl, blemish, "aPosition", list(s => s.point), 3); attribute(gl, blemish, "aNormal", list(s => s.normal), 3);
      attribute(gl, blemish, "aSpot", list(s => [s.mm, s.photo]), 2);
    });
    sheetTexture(gl, UNIT.features, paint.features);
    sheetTexture(gl, UNIT.beard, paint.beard);
    skinTexture(gl, skin);
    parts = { face, blemish, faceShape, blemishShape, drawShadow: createShadow(gl) };
  }

  function place(part, look, turn, view) {
    gl.useProgram(part.program);
    gl.uniformMatrix4fv(part.at("uView"), false, view);
    gl.uniformMatrix3fv(part.at("uTurn"), false, turn);
    gl.uniform2f(part.at("uWidth"), ...look.width);
  }

  function drawFace({ face, faceShape }, look) {
    for (const [name, unit] of [["uFeatures", UNIT.features], ["uBeard", UNIT.beard], ["uSkin", UNIT.skin]]) gl.uniform1i(face.at(name), unit);
    for (const [name, key] of [["uTone", "tone"], ["uRedStep", "redStep"], ["uPlaster", "plaster"]]) gl.uniform3fv(face.at(name), look.colors[key]);
    const before = Math.floor(look.photo);
    gl.uniform3f(face.at("uLayers"), before, Math.min(before + 1, skin.layers - 2), look.photo - before);
    for (const [name, value] of [["uAverage", look.average], ["uAverageLayer", skin.layers - 1], ["uStrength", look.strength], ["uBeardAmount", look.beard]]) gl.uniform1f(face.at(name), value);
    gl.uniform1fv(face.at("uGrain"), look.grain);
    gl.bindVertexArray(faceShape);
    gl.drawElements(gl.TRIANGLES, mesh.indices.length, gl.UNSIGNED_SHORT, 0);
  }

  function drawBlemishes({ blemish, blemishShape }, look) {
    gl.uniform1f(blemish.at("uPixelsPerCm"), canvas.height / (2 * look.frame[0]));
    gl.uniform1f(blemish.at("uPhoto"), look.photo);
    gl.uniform1f(blemish.at("uAlpha"), (1 - look.average) * look.colors.spotAlpha);
    gl.uniform3fv(blemish.at("uColor"), look.colors.spot);
    gl.depthMask(false);
    gl.bindVertexArray(blemishShape);
    gl.drawArrays(gl.POINTS, 0, spots.length);
    gl.depthMask(true);
  }

  build();
  canvas.addEventListener("webglcontextlost", e => e.preventDefault());
  canvas.addEventListener("webglcontextrestored", () => { build(); onRestored?.(); });

  return {
    /** The canvas is shared between renders of the page, so only the latest caller is told to redraw. */
    onRestore(redraw) { onRestored = redraw; },
    resize: (width, height) => fitCanvas(canvas, width, height),
    draw(look) {
      if (gl.isContextLost() || !canvas.width || !canvas.height) return;
      const turn = turnMatrix(look.yaw), view = viewMatrix(turn, canvas.width / canvas.height, look.frame);
      startFrame(gl);
      parts.drawShadow(look.yaw);
      place(parts.face, look, turn, view);
      drawFace(parts, look);
      if (!spots.length) return;
      place(parts.blemish, look, turn, view);
      drawBlemishes(parts, look);
    },
  };
}
