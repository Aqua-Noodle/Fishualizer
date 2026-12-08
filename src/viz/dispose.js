// Gibt Geometrien, Materialien und Texturen eines Objektbaums frei (GPU-Speicher).
export function disposeScene(scene) {
  const textures = new Set();
  scene.traverse((o) => {
    o.geometry?.dispose();
    const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
    for (const m of mats) {
      for (const v of Object.values(m)) if (v && v.isTexture) textures.add(v);
      if (m.uniforms) for (const u of Object.values(m.uniforms)) if (u?.value?.isTexture) textures.add(u.value);
      m.dispose();
    }
  });
  textures.forEach((t) => t.dispose());
}
