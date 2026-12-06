'use client';

import { useEffect, useRef } from 'react';
import * as THREE from 'three';

export function OrbitalScene() {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const surface = host.current;
    if (!surface) return;
    let renderer: THREE.WebGLRenderer;
    try { renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true }); } catch { return; }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.6));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.55;
    surface.append(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 80);
    camera.position.set(0, 0, 11);
    const structure = new THREE.Group();
    scene.add(structure);
    const ambient = new THREE.AmbientLight('#ac94fe', 2.5);
    const key = new THREE.PointLight('#cfb9ff', 74);
    key.position.set(-3.8, 4.5, 4.5);
    const rim = new THREE.PointLight('#8963fd', 75);
    rim.position.set(4, -2.5, 1.5);
    scene.add(ambient, key, rim);

    const ring = new THREE.TorusGeometry(1.72, 0.11, 18, 152);
    const colors = ['#ac87ea', '#5f49bf', '#a180d3'];
    const rotations = [[0.43, 0.64, -0.39], [1.02, -0.55, 0.36], [-0.81, 0.45, 0.72]];
    const orbits = rotations.map(([x, y, z], index) => {
      const orbit = new THREE.Group();
      orbit.rotation.set(x ?? 0, y ?? 0, z ?? 0);
      const body = new THREE.Mesh(ring, new THREE.MeshStandardMaterial({
        color: colors[index], metalness: 0.52, roughness: 0.22, emissive: '#29134d', emissiveIntensity: 0.34,
      }));
      const line = new THREE.Mesh(new THREE.TorusGeometry(1.92, 0.009, 6, 128), new THREE.MeshBasicMaterial({
        color: '#b998ff', transparent: true, opacity: 0.42,
      }));
      const marker = new THREE.Mesh(new THREE.SphereGeometry(0.067, 14, 12), new THREE.MeshBasicMaterial({
        color: index === 1 ? '#d8fa9e' : '#f3dbff',
      }));
      orbit.add(body, line, marker);
      structure.add(orbit);
      return marker;
    });
    const crystalGeometry = new THREE.OctahedronGeometry(0.64);
    const crystal = new THREE.Mesh(crystalGeometry, new THREE.MeshStandardMaterial({
      color: '#e1cbff', emissive: '#5c32a6', emissiveIntensity: 0.7, roughness: 0.17, metalness: 0.28,
    }));
    const outline = new THREE.LineSegments(new THREE.EdgesGeometry(crystalGeometry), new THREE.LineBasicMaterial({
      color: '#e4ceff', transparent: true, opacity: 0.6,
    }));
    crystal.add(outline);
    structure.add(crystal);

    const coordinates = new Float32Array(144 * 3);
    for (let i = 0; i < 144; i++) {
      const angle = i * 2.399963;
      const radius = 1.8 + ((i * 43) % 144) / 66;
      coordinates.set([radius * Math.cos(angle), radius * Math.sin(angle), ((i * 83) % 144) / 48 - 1.5], i * 3);
    }
    const particles = new THREE.BufferGeometry();
    particles.setAttribute('position', new THREE.BufferAttribute(coordinates, 3));
    structure.add(new THREE.Points(particles, new THREE.PointsMaterial({
      color: '#c4a3fc', size: 0.021, transparent: true, opacity: 0.7,
    })));

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    const pointer = new THREE.Vector2();
    let frame = 0;
    let start = performance.now();
    const draw = (time: number) => {
      const t = reduced.matches ? 0 : (time - start) / 1000;
      structure.rotation.set(0.29 + pointer.y * 0.13, -0.30 + t * 0.19 + pointer.x * 0.15, -0.17);
      crystal.rotation.set(t * 0.22, t * 0.36, 0.3);
      orbits.forEach((marker, i) => {
        const angle = t * (0.38 + i * 0.16) + i * 2.05 + 0.4;
        marker.position.set(Math.cos(angle) * 1.92, Math.sin(angle) * 1.92, 0.035);
      });
      renderer.render(scene, camera);
      if (!reduced.matches) frame = requestAnimationFrame(draw);
    };
    const animate = () => { cancelAnimationFrame(frame); start = performance.now(); draw(start); };
    const resize = () => {
      const { clientWidth: width, clientHeight: height } = surface;
      if (!width || !height) return;
      renderer.setSize(width, height);
      camera.aspect = width / height;
      camera.position.z = width < height ? 13 : 10.3;
      camera.updateProjectionMatrix();
      if (reduced.matches) renderer.render(scene, camera);
    };
    const move = (event: PointerEvent) => {
      if (reduced.matches) return;
      const bounds = surface.getBoundingClientRect();
      pointer.set(((event.clientX - bounds.left) / bounds.width) * 2 - 1, ((event.clientY - bounds.top) / bounds.height) * 2 - 1);
    };
    const reset = () => pointer.set(0, 0);
    const observer = new ResizeObserver(resize);
    observer.observe(surface);
    surface.addEventListener('pointermove', move);
    surface.addEventListener('pointerleave', reset);
    reduced.addEventListener('change', animate);
    resize();
    animate();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      surface.removeEventListener('pointermove', move);
      surface.removeEventListener('pointerleave', reset);
      reduced.removeEventListener('change', animate);
      const geometries = new Set<THREE.BufferGeometry>();
      const materials = new Set<THREE.Material>();
      scene.traverse(node => {
        if (node instanceof THREE.Mesh || node instanceof THREE.LineSegments || node instanceof THREE.Points) {
          geometries.add(node.geometry);
          for (const material of Array.isArray(node.material) ? node.material : [node.material]) materials.add(material);
        }
      });
      geometries.forEach(geometry => geometry.dispose());
      materials.forEach(material => material.dispose());
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, []);
  return <div className="orbital-scene" ref={host} aria-hidden="true" />;
}
