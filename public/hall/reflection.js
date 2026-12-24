// 键盘盖漆面倒影:把琴键和双手按键盘盖所在平面镜像渲染到一张贴图,再按菲涅尔叠到黑漆上。
// 只渲染 layer 1 里的物体(琴键、双手、袖子、灯光),开销很小。

import * as THREE from "three";

export const MIRROR_LAYER = 1;

export function createLacquerReflection({ renderer, scene, mesh, parent, point, normal, size = [1024, 384] }) {
  const target = new THREE.WebGLRenderTarget(size[0], size[1], { type: THREE.HalfFloatType, samples: 4 });
  const uniforms = {
    tMirror: { value: target.texture },
    uMirrorMatrix: { value: new THREE.Matrix4() },
    uMirror: { value: 0 },
  };
  const mat = mesh.material;
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nuniform mat4 uMirrorMatrix; varying vec4 vMirror;")
      .replace("#include <project_vertex>", "#include <project_vertex>\nvMirror = uMirrorMatrix * modelMatrix * vec4(transformed, 1.0);");
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform sampler2D tMirror; uniform float uMirror; varying vec4 vMirror;")
      .replace(
        "#include <opaque_fragment>",
        `if (uMirror > 0.0 && vMirror.w > 0.0) {
          vec2 muv = vMirror.xy / vMirror.w;
          vec3 mc = vec3(0.0); // 漆面不是镜子:略微糊一点
          mc += texture2D(tMirror, muv).rgb * 0.4;
          mc += (texture2D(tMirror, muv + vec2(.0016, .0)).rgb + texture2D(tMirror, muv - vec2(.0016, .0)).rgb) * 0.15;
          mc += (texture2D(tMirror, muv + vec2(.0, .004)).rgb + texture2D(tMirror, muv - vec2(.0, .004)).rgb) * 0.15;
          float fr = 0.1 + 0.9 * pow(1.0 - clamp(dot(normalize(vNormal) * faceDirection, normalize(vViewPosition)), 0.0, 1.0), 5.0);
          vec2 fade = smoothstep(vec2(0.0), vec2(0.03), muv) * smoothstep(vec2(0.0), vec2(0.03), 1.0 - muv);
          outgoingLight += min(mc, vec3(4.0)) * fr * uMirror * fade.x * fade.y;
        }
        #include <opaque_fragment>`
      );
  };
  mat.needsUpdate = true;

  const cam = new THREE.PerspectiveCamera();
  cam.layers.set(MIRROR_LAYER);
  const P = new THREE.Vector3(), N = new THREE.Vector3(), C = new THREE.Vector3(), V = new THREE.Vector3(), T = new THREE.Vector3(), M3 = new THREE.Matrix3(), rot = new THREE.Matrix4();

  return {
    set strength(v) {
      uniforms.uMirror.value = v;
    },
    render(camera) {
      if (!(uniforms.uMirror.value > 0)) return;
      P.copy(point).applyMatrix4(parent.matrixWorld);
      N.copy(normal).applyMatrix3(M3.getNormalMatrix(parent.matrixWorld)).normalize();
      C.setFromMatrixPosition(camera.matrixWorld);
      V.subVectors(P, C);
      if (V.dot(N) > 0) return; // 从背后看
      V.reflect(N).negate().add(P);
      rot.extractRotation(camera.matrixWorld);
      T.set(0, 0, -1).applyMatrix4(rot).add(C);
      T.subVectors(P, T).reflect(N).negate().add(P);
      cam.position.copy(V);
      cam.up.set(0, 1, 0).applyMatrix4(rot).reflect(N);
      cam.lookAt(T);
      cam.near = camera.near;
      cam.far = 12;
      cam.updateMatrixWorld();
      cam.projectionMatrix.copy(camera.projectionMatrix);
      cam.projectionMatrixInverse.copy(camera.projectionMatrixInverse);
      uniforms.uMirrorMatrix.value.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(cam.projectionMatrix).multiply(cam.matrixWorldInverse);

      const prevTarget = renderer.getRenderTarget(), prevAuto = renderer.shadowMap.autoUpdate, prevBg = scene.background;
      renderer.shadowMap.autoUpdate = false;
      scene.background = null; // 雾和灯光保持不变,否则每帧都要切换着色器
      renderer.setRenderTarget(target);
      renderer.clear();
      renderer.render(scene, cam);
      renderer.setRenderTarget(prevTarget);
      scene.background = prevBg;
      renderer.shadowMap.autoUpdate = prevAuto;
    },
  };
}
