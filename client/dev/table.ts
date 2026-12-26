// Developer page: the characters in the real room, with a camera that can go anywhere.
//   /dev/table.html?looks=0,1,2,3,4,5,6,7,8[&light=fairy|night][&low=1]      then  window.shoot({ ... })
import * as THREE from 'three';
import { Stage } from '../src/three/stage.ts';
import { Avatar } from '../src/three/avatar.ts';
import { useStore } from '../src/store.ts';
import type { SeatView, View } from '../../shared/protocol.ts';

const q = new URLSearchParams(location.search), looks = (q.get('looks') ?? '0,1,2,3,4,5,6,7,8').split(',').map(Number), at = q.get('light') ?? 'tube';
const seats = looks.map((look, seat) => ({ seat, id: `p${seat}`, name: `P${seat}`, look, bot: true, online: true, status: 'in', stack: 1000, bet: 0, label: null, cards: [-1, -1], hand: null, net: 0, talking: false } as unknown as SeatView)).filter((s) => s.look >= 0);
const view = { code: 'TEST', name: '', now: 0, phase: 'bet', started: true, paused: false, host: 'x', settings: {}, seats, free: false, hand: { no: 1, button: 0, toAct: Number(q.get('act') ?? 2), board: [12, 25, 38], pots: [120], total: 120, paying: null }, last: null, people: [], asks: [], room: { tube: at === 'tube', fairy: at !== 'night', fan: false }, ev: [], me: { seat: Number(q.get('me') ?? -1), id: `p${q.get('me') ?? 'x'}` } } as unknown as View;
useStore.setState({ view, cards: null } as never);
const stage = new Stage(document.getElementById('box')!) as any; stage.ratio = devicePixelRatio; if (q.has('low')) Avatar.low = true;
await stage.init(); cancelAnimationFrame(stage.raf); stage.frame = () => {}; stage.resize();

interface Shot { seat?: number; dist?: number; turn?: number; up?: number; rise?: number; fov?: number; from?: number[]; to?: number[]; gaze?: 'cam' | 'mid' | number; smile?: number; play?: string; t?: number; w?: number; h?: number; think?: boolean; bone?: string; lie?: [number, number]; steady?: number | boolean; seat3d?: boolean; type?: string }
const people = () => [...stage.players.values()].map((p: any) => p).sort((a: any, b: any) => a.seat - b.seat);
/** `turn`: degrees around the face, 0 = straight in front. `up`: camera above the eyes. `rise`: what is in the middle of the picture, above the head bone. */
(window as any).shoot = (o: Shot): string => {
  const cam: THREE.PerspectiveCamera = stage.cam, all = people(), p = all.find((a: any) => a.seat === (o.seat ?? 0));
  const place = () => { if (o.from) { cam.position.fromArray(o.from); cam.lookAt(new THREE.Vector3().fromArray(o.to!)); } else { const h = o.bone ? p.av.rig.bones[o.bone].getWorldPosition(new THREE.Vector3()) : p.av.headAt(), y = p.av.root.rotation.y + (o.turn ?? 0) * Math.PI / 180, d = o.dist ?? 0.7, c = h.clone().add(new THREE.Vector3(0, o.rise ?? (o.bone ? 0 : 0.07), 0)); cam.position.set(c.x + Math.sin(y) * d, c.y + (o.up ?? 0.02), c.z + Math.cos(y) * d); cam.lookAt(c); } cam.updateMatrixWorld(); };
  if (o.w) { stage.gl.setPixelRatio(1); stage.gl.setSize(o.w, o.h, false); cam.aspect = o.w / o.h!; } cam.fov = o.fov ?? 24; cam.updateProjectionMatrix();
  for (const a of all) { a.av.visible = true; a.av.smile = o.smile ?? 0.32; a.av.thinking = !!o.think && a === p; a.av.peeking = false; a.av.hasCards = true; if (o.play && a === p) a.av.play(o.play); if (o.lie) a.av.lie = [...o.lie]; if (o.steady) { a.av.seed = 3; a.av.t = o.steady === true ? 5 : o.steady; a.av.shift = 99; } }
  place(); const n = Math.round((o.t ?? 1.6) / 0.02);
  for (let i = 0; i < n; i++) { for (const a of all) { a.av.gaze = o.gaze === 'mid' ? new THREE.Vector3(-0.52, 0.76, 1.85) : typeof o.gaze === 'number' ? (a.seat === o.gaze ? new THREE.Vector3(-0.52, 0.76, 1.85) : all.find((b: any) => b.seat === o.gaze).av.root.position.clone().setY(1.25)) : cam.position.clone(); if (i > n - 14) { a.av.blink.at = 2; a.av.blink.t = 9; } a.av.update(0.02); } }
  place(); stage.gl.render(stage.scene, cam); return stage.canvas.toDataURL(o.type ?? 'image/png');
};
(window as any).stage = stage; (window as any).THREE = THREE; document.title = 'ready';
