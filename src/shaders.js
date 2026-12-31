/* GLSL for the visualiser. One frame is:
 *  WARP pass:     warps/rotates/zooms/hue-shifts the previous frame
 *                 (this is the MilkDrop / WMP-Ambience trick: trails that melt into tunnels)
 *  EMITTER passes: paint new audio-driven shapes over it. Each shape is its own small program, so scenes can
 *                 layer several, crossfades keep both sides' own symmetry, and startup compiles stay quick
 *  POST pass:     mirror, mip-chain bloom, chromatic aberration, liquid wobble, palette, tonemap, vignette, dither
 *
 * The clocks (uPhase, uTime, uFlow) wrap round so the picture stays crisp after hours of play. For that wrap to be
 * invisible, use uPhase/uTime inside sin/cos with multipliers that are whole hundredths (0.07, 1.3, ...), and when
 * a 0..1 cycle is needed (hue, palettes) use uPhase / TAU * 0.25 or similar.
 */
window.SHADERS = (function () {
  const VERT = `#version 300 es
void main(){
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

  const COMMON = `#version 300 es
precision highp float;
precision highp sampler2D;
const float PI  = 3.14159265359;
const float TAU = 6.28318530718;
mat2 rot(float a){ float s = sin(a), c = cos(a); return mat2(c, -s, s, c); }
vec3 hsv(float h, float s, float v){
  vec3 k = clamp(abs(fract(h + vec3(0.0, 2.0/3.0, 1.0/3.0)) * 6.0 - 3.0) - 1.0, 0.0, 1.0);
  return v * mix(vec3(1.0), k, s);
}
vec3 pal(float t){ return 0.5 + 0.5 * cos(TAU * (t + vec3(0.0, 0.33, 0.67))); }
vec3 hueRot(vec3 c, float a){
  float ca = cos(a), sa = sin(a);
  vec3 k = vec3(0.57735027);
  return c * ca + cross(k, c) * sa + k * dot(k, c) * (1.0 - ca);
}
vec2 kaleido(vec2 p, float n){
  if (n < 1.5) return p;
  float r = length(p);
  float a = atan(p.y, p.x);
  float seg = TAU / n;
  a = mod(a, seg);
  a = abs(a - seg * 0.5);
  return r * vec2(cos(a), sin(a));
}
`;

  /* ------------------------------------------------------------------ warp */
  const WARP = COMMON + `
uniform sampler2D uPrev;
uniform vec2  uRes;
uniform float uTime, uPhase, uHue, uK;
uniform float uZoom, uRot, uSwirl, uWarp, uDecay, uHueShift, uBlur;
uniform float uRipple, uVortex, uKaleido;
uniform vec2  uDrift;
uniform vec2  uShock;       // the drop's shockwave: radius, strength
uniform vec4  uBrush;       // last and current pointer position (a segment, so fast strokes don't break into dots)
uniform vec3  uWell;        // gravity well under the right mouse button: xy, strength
uniform float uPaint;
out vec4 outColor;

float segment(vec2 p, vec2 a, vec2 b){
  vec2 pa = p - a, ba = b - a;
  return length(pa - ba * clamp(dot(pa, ba) / max(dot(ba, ba), 1e-6), 0.0, 1.0));
}

void main(){
  vec2 p = (gl_FragCoord.xy - 0.5 * uRes) / (0.5 * uRes.y);
  float r = length(p);

  // where did this pixel come from on the previous frame?
  vec2 q = rot(uRot + uSwirl * r) * p;
  q *= uZoom * (1.0 + uRipple * sin(r * 10.0 - uPhase * 3.0));
  // liquid domain warp; the value at the origin is subtracted so it never becomes a constant "wind"
  vec2 w0 = vec2(sin(uPhase * 1.3 + sin(uPhase * 0.7)), cos(-uPhase * 1.1 + cos(-uPhase * 0.5)));
  q += uWarp * (vec2(sin(q.y * 2.7 + uPhase * 1.3 + sin(q.x * 1.9 + uPhase * 0.7)),
                     cos(q.x * 2.3 - uPhase * 1.1 + cos(q.y * 2.1 - uPhase * 0.5))) - w0);
  // a pair of counter-rotating whirlpools orbiting the middle
  if (uVortex != 0.0){
    vec2 v = 0.6 * vec2(cos(uPhase * 0.4), sin(uPhase * 0.31));
    vec2 d1 = q - v, d2 = q + v;
    q += (rot( uVortex * exp(-dot(d1, d1) * 4.0)) * d1 - d1)
       + (rot(-uVortex * exp(-dot(d2, d2) * 4.0)) * d2 - d2);
  }
  float ring = (r - uShock.x) * 5.0;
  q -= p / max(r, 0.08) * uShock.y * exp(-ring * ring);
  vec2 dw = p - uWell.xy;
  float pull = uWell.z * exp(-dot(dw, dw) * 3.0);
  q += (rot(pull * 1.6) * dw - dw) + dw * pull * 0.9;
  q += uDrift;
  vec2 suv = q * 0.5 * vec2(uRes.y / uRes.x, 1.0) + 0.5;

  vec3 prev = textureLod(uPrev, suv, 0.0).rgb;
  prev = mix(prev, textureLod(uPrev, suv, 1.5).rgb, uBlur);   // soft diffusion = glowy trails
  prev = max(hueRot(prev, uHueShift), 0.0) * uDecay;
  prev = max(mix(vec3(dot(prev, vec3(0.299, 0.587, 0.114))), prev, 1.0 + 0.02 * uK), 0.0);   // keep trails vivid, not grey

  // finger-painting with the mouse
  if (uPaint > 0.0){
    vec2 pk = kaleido(p, uKaleido), a = kaleido(uBrush.xy, uKaleido), b = kaleido(uBrush.zw, uKaleido);
    float d = uKaleido > 1.5 && distance(a, b) > 0.5 ? length(pk - b) : segment(pk, a, b);   // no lines across a fold
    vec3 e = uPaint * hsv(uHue + uTime / TAU * 0.5, 0.9, 1.0) * (exp(-d * d * 700.0) + 0.25 * exp(-d * d * 90.0));
    prev = prev * pow(1.0 - 0.65 * min(max(e.r, max(e.g, e.b)), 1.0), uK) + e;
  }
  outColor = vec4(min(prev, vec3(2.0)), 1.0);
}`;

  /* ------------------------------------------------------------------ emitters */
  const EMIT_HEAD = COMMON + `
uniform sampler2D uAudio;   // 512x2: row0 = log spectrum, row1 = waveform
uniform vec2  uRes;
uniform float uPhase, uFlow, uHue, uKaleido;
uniform float uBass, uMid, uHigh, uBeat, uEnergy, uFlux, uPulse, uDrop;
uniform float uGain, uWeight, uFade, uK;
out vec4 outColor;

float spec(float x){ return textureLod(uAudio, vec2(clamp(x, 0.0, 1.0), 0.25), 0.0).r; }
float wav (float x){ return textureLod(uAudio, vec2(clamp(x, 0.0, 1.0), 0.75), 0.0).r * 2.0 - 1.0; }
float hash1(vec2 p){ vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
vec2  hash2(vec2 p){ vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); q += dot(q, q.yzx + 33.33); return fract((q.xx + q.yz) * q.zy); }
float noise(vec2 p){
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash1(i), hash1(i + vec2(1, 0)), f.x), mix(hash1(i + vec2(0, 1)), hash1(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p){ return 0.55 * noise(p) + 0.29 * noise(p * 2.03 + 7.1) + 0.16 * noise(p * 4.1 + 3.7); }
`;
  // New ink partially covers old ink instead of adding up to white. Per 1/60 s, what's there keeps `keep` of its light.
  // For a frame that lasts uK of those, both the covering and the light added are worked out so that the picture settles
  // at exactly the same brightness on a 30, 60 or 240 Hz display.
  const EMIT_MAIN = `
void main(){
  vec2 p = (gl_FragCoord.xy - 0.5 * uRes) / (0.5 * uRes.y);
  vec3 e = emit(kaleido(p, uKaleido)) * uGain * (1.0 + 0.45 * uBeat + 0.3 * uFlux);
  e = clamp(e, 0.0, 1.6) * uWeight;
  float cover = 1.0 - 0.65 * min(max(e.r, max(e.g, e.b)), 1.0);
  float keep = uFade * cover;
  outColor = vec4(e * (1.0 - pow(keep, uK)) / (1.0 - keep), 1.0 - pow(cover, uK));
}`;

  const EMITTERS = {
    // pulsing waveform ring + radial spectrum spikes
    halo: `vec3 emit(vec2 p){
  float r = length(p);
  float u = abs(atan(p.y, p.x)) / PI;
  float base = 0.30 + 0.11 * uBass + 0.04 * uBeat;
  float d = abs(r - (base + wav(u * 0.9) * 0.20));
  float ring = exp(-d * d * 5000.0) + 0.22 * exp(-d * 16.0);
  float cell = floor(u * 40.0) / 40.0;
  float within = abs(fract(u * 40.0) - 0.5);
  float len = spec(cell * 0.92) * 0.62;
  float rr = r - (base + 0.07);
  float bar = smoothstep(0.0, 0.012, rr) * smoothstep(len + 0.012, len, rr) * smoothstep(0.5, 0.28, within);
  vec3 c = hsv(uHue + u * 0.55 + r * 0.25, 0.85, 1.0) * ring;
  c += hsv(uHue + 0.5 + cell * 0.8, 0.8, 1.0) * bar * 0.9;
  return c;
}`,

    // classic mirrored spectrum bars + scope line (the Windows Media Player "Bars and Waves" homage)
    bars: `vec3 emit(vec2 p){
  float asp = uRes.x / uRes.y;
  float x = clamp(abs(p.x) / (asp * 0.95), 0.0, 0.999);
  float nb = 36.0;
  float cell = floor(x * nb) / nb;
  float f = fract(x * nb);
  float h = spec(cell * 0.88) * 0.95;
  float gap = smoothstep(0.08, 0.22, f) * smoothstep(0.92, 0.78, f);
  float bar = step(abs(p.y), h) * gap;
  vec3 c = hsv(uHue + cell * 0.7, 0.8, 0.55 + 0.45 * abs(p.y) / max(h, 0.05)) * bar;
  float line = exp(-pow((p.y - wav(x * 0.9) * 0.38) * 55.0, 2.0));
  c += hsv(uHue + 0.5, 0.35, 1.0) * line * 0.9;
  return c;
}`,

    // XY oscilloscope (lissajous) drawn from the waveform and a quarter-cycle-delayed copy
    scope: `vec3 emit(vec2 p){
  p = rot(uPhase * 0.15) * p;
  float d = 1e9;
  vec2 prev = vec2(wav(0.0), wav(0.25)) * 0.75;
  for (int i = 1; i <= 40; i++){
    float t = float(i) / 40.0 * 0.5;
    vec2 cur = vec2(wav(t), wav(t + 0.25)) * 0.75;
    vec2 pa = p - prev, ba = cur - prev;
    float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-6), 0.0, 1.0);
    d = min(d, length(pa - ba * h));
    prev = cur;
  }
  float g = exp(-d * d * 16000.0) + 0.22 * exp(-d * 22.0);
  return hsv(uHue + d * 1.5 + uPhase / TAU * 0.25, 0.85, 1.0) * g;
}`,

    // Julia set whose parameter orbits with the music
    julia: `vec3 emit(vec2 p){
  float t = uPhase * 0.09;
  vec2 c = 0.7885 * (1.0 + 0.04 * uBass) * vec2(cos(t), sin(t));
  vec2 z = rot(uPhase * 0.06) * p * 1.55;
  float it = 0.0, m2 = 0.0;
  for (int i = 0; i < 42; i++){
    z = vec2(z.x * z.x - z.y * z.y, 2.0 * z.x * z.y) + c;
    m2 = dot(z, z);
    if (m2 > 256.0) break;
    it += 1.0;
  }
  float esc = step(256.0, m2);
  float sit = it - log2(max(log2(max(m2, 1.0001)), 1e-4)) + 2.0;
  // thin glowing contour bands that crawl outward, instead of a filled region
  float v = pow(0.5 + 0.5 * sin(sit * 0.9 - uPhase * 2.2), 8.0);
  float near = smoothstep(3.0, 15.0, sit);   // only filaments close to the fractal's edge glow
  vec3 col = pal(sit * 0.05 + uHue) * v * esc * (0.8 + 0.9 * uBass) * near * 2.3;
  col += (1.0 - esc) * pal(uHue + 0.5 + length(z) * 0.15) * 0.006 * (0.5 + uMid);
  return col;
}`,

    // hyperspace hex tunnel; each ring listens to a different frequency
    tunnel: `vec3 emit(vec2 p){
  float r = length(p) + 1e-4;
  float a = atan(p.y, p.x);
  float seg = TAU / 6.0;
  float d = r * cos(mod(a + seg * 0.5, seg) - seg * 0.5);
  // Rings live in log-polar space and scroll by uFlow, the exact outward drift the feedback applies each frame,
  // so what we paint lines up with what the loop already carried out: crisp rings at every radius, no smear.
  float z = (log(d + 0.001) - uFlow) * 2.0;
  float id = floor(z);
  float f = abs(fract(z) - 0.5);
  float line = exp(-f * f * 420.0);
  float s = spec(fract(id * 0.137) * 0.85);
  float pulse = pow(uBeat, 3.0);
  return pal(id * 0.11 + uHue) * line * (0.12 + 1.1 * s + 1.4 * pulse);
}`,

    // lava-lamp metaballs, one per frequency region
    blobs: `vec3 emit(vec2 p){
  float f = 0.0; vec3 col = vec3(0.0);
  for (int i = 0; i < 7; i++){
    float fi = float(i);
    float s = spec(0.04 + fi * 0.12);
    vec2 c = 0.62 * vec2(sin(uPhase * (0.30 + fi * 0.11) + fi * 1.7), cos(uPhase * (0.27 + fi * 0.07) + fi * 2.3));
    float rad = 0.07 + 0.13 * s + 0.04 * uBeat;
    float v = rad * rad / (dot(p - c, p - c) + 1e-4);
    f += v;
    col += pal(fi * 0.14 + uHue) * v;
  }
  float edge = exp(-pow((f - 1.0) * 9.0, 2.0));
  return (col / max(f, 1e-4)) * (edge * 1.3 + 0.05 * smoothstep(1.5, 4.0, f));
}`,

    // 1967 liquid light show: coloured oil and water squashed between two clock glasses on an overhead projector
    liquid: `vec3 emit(vec2 p){
  vec2 o = 2.5 * vec2(cos(uPhase * 0.05), sin(uPhase * 0.05));
  vec2 q = p * 1.15 + o;
  vec2 w = vec2(fbm(q + vec2(sin(uPhase * 0.11), 3.1)), fbm(q + vec2(5.2, cos(uPhase * 0.13)))) * 2.0 - 1.0;
  vec2 q2 = q + w * (1.5 + 0.5 * uBass);
  float f = fbm(q2 * 1.3 + vec2(1.7, 9.2));
  float g = fbm(q2 * 0.8 - w + 4.0);
  // edges of the oil: thin where the pools meet
  float bands = f * 7.0 + 0.6 * sin(uPhase * 0.3);
  float edge = abs(fract(bands) - 0.5) * 2.0;
  float line = pow(1.0 - edge, 9.0);
  float id = floor(bands);
  float loud = spec(0.08 + 0.13 * mod(id, 6.0));
  vec3 ink = pal(uHue + g * 1.4 + id * 0.17);
  // little bubbles that swell on the beat
  vec2 cell = floor(q2 * 5.0), h = hash2(cell);
  float b = length(fract(q2 * 5.0) - 0.25 - 0.5 * h) - (0.05 + 0.13 * h.x * (0.4 + uBeat));
  float bubble = exp(-b * b * 1400.0) * step(0.62, h.y);
  return ink * (line * (0.25 + 1.5 * loud) + 0.035 * (0.3 + loud) * smoothstep(0.35, 0.7, g))
       + pal(uHue + 0.5 + h.x) * bubble * (0.3 + 0.9 * uMid);
}`,

    // the Flower of Life: overlapping circles on a hex lattice, each ring of petals listening to its own band
    flower: `vec3 emit(vec2 p){
  p = rot(uPhase * 0.05) * p * (2.9 - 0.35 * uPulse - 0.25 * uBass);
  const vec2 bx = vec2(1.0, 0.0), by = vec2(0.5, 0.8660254);
  float jy = floor(p.y / by.y + 0.5), jx = floor(p.x - jy * 0.5 + 0.5);
  vec3 col = vec3(0.0);
  for (int j = -2; j <= 2; j++) for (int i = -2; i <= 2; i++){
    vec2 c = bx * (jx + float(i)) + by * (jy + float(j));
    float ring = length(c);
    if (ring > 3.1) continue;
    float s = spec(0.03 + ring * 0.26);
    float d = abs(length(p - c) - 1.0);
    col += pal(uHue + ring * 0.13 + atan(c.y, c.x) / TAU) * (exp(-d * d * 2600.0) + 0.05 * exp(-d * 14.0)) * (0.10 + 0.95 * s * s);
  }
  return col * 1.15;
}`,

    // a sunflower that never stops growing: seeds at the golden angle, sized by the spectrum
    sunflower: `vec3 emit(vec2 p){
  float grow = uPhase / TAU * 10.0, f = fract(grow), base = floor(grow);
  vec3 col = vec3(0.0);
  for (int i = 0; i < 110; i++){
    float n = float(i) + f, r = 0.098 * sqrt(n) * (1.0 + 0.06 * uPulse);
    if (r > length(p) + 0.12) break;
    if (r < length(p) - 0.12) continue;
    float id = base - float(i);
    float a = fract(id * 0.382) * TAU + uPhase * 0.03;
    float s = spec(float(i) / 118.0);
    float rad = (0.008 + 0.036 * s) * smoothstep(0.0, 3.0, n);
    vec2 d = p - r * vec2(cos(a), sin(a));
    float l = length(d) - rad;
    col += pal(uHue + float(i) * 0.009 + 0.3 * s) * (exp(-l * l * 9000.0) + 0.35 * smoothstep(0.004, -0.01, l)) * (0.25 + 1.1 * s);
  }
  return col;
}`,

    // flying through a star field; the feedback stretches the stars into light-speed streaks
    stars: `vec3 emit(vec2 p){
  vec3 col = vec3(0.0);
  for (int i = 0; i < 6; i++){
    float fi = float(i);
    float z = fract(fi / 6.0 + uFlow * 0.1);
    float scale = mix(9.0, 0.6, z);
    vec2 q = rot(fi * 1.1) * p * scale + fi * 19.0;
    vec2 id = floor(q), h = hash2(id + fi * 7.0);
    vec2 d = fract(q) - 0.2 - 0.6 * h;
    float s = spec(h.x * 0.9);
    float on = step(0.45, hash1(id + 3.3 + fi));
    float fade = smoothstep(0.0, 0.25, z) * smoothstep(1.0, 0.85, z);
    float size = scale * 0.0045 * (0.7 + 1.8 * s + uBeat);
    col += pal(uHue + h.y * 0.8) * on * fade * exp(-dot(d, d) / (size * size)) * (0.5 + 1.8 * s);
  }
  // a faint nebula behind them, so quiet passages aren't empty
  float n = fbm(rot(uPhase * 0.02) * p * 1.8 + 11.0);
  return col * 1.5 + pal(uHue + n * 1.5) * pow(n, 5.0) * 0.5 * (0.2 + uMid);
}`,

    // ripples from three wandering stones: interference fringes that breathe
    moire: `vec3 emit(vec2 p){
  float v = 0.0;
  for (int i = 0; i < 3; i++){
    float fi = float(i);
    vec2 c = (0.35 + 0.3 * fi) * vec2(cos(uPhase * (0.21 + 0.08 * fi) + fi * 2.1), sin(uPhase * (0.17 + 0.09 * fi) + fi * 4.2));
    float r = length(p - c);
    v += sin(r * (17.0 + 4.0 * fi) - uPhase * 2.0) * exp(-r * 0.55) * (0.5 + 0.9 * spec(0.05 + 0.25 * fi));
  }
  float line = exp(-pow((fract(v * 1.3 + 0.5) - 0.5) * 7.0, 2.0));
  return pal(uHue + v * 0.22 + length(p) * 0.2) * line * (0.10 + 0.75 * uEnergy) * smoothstep(0.05, 0.6, abs(v) + 0.25 * uBeat);
}`,

    // a Kali-set fractal: fold, invert, repeat. Looks like stained glass seen from inside a jewel
    jewel: `vec3 emit(vec2 p){
  vec2 z = rot(uPhase * 0.04) * p * (1.15 - 0.10 * uPulse);
  vec2 c = vec2(0.80 + 0.12 * sin(uPhase * 0.11), 0.58 + 0.12 * cos(uPhase * 0.07));
  float grow = 1.15;                       // how magnified this spot is, to turn fractal distance into screen distance
  vec3 col = vec3(0.0);
  for (int i = 0; i < 6; i++){
    float m = clamp(dot(z, z), 0.08, 6.0);
    z = abs(z) / m - c; grow /= m;
    float fi = float(i), s = spec(0.04 + fi * 0.13);
    float seen = 1.0 / (1.0 + grow * grow * 0.012);
    float d = min(abs(z.x), abs(z.y)) / grow, o = abs(length(z) - 0.5) / grow;
    col += pal(uHue + fi * 0.13 + length(z) * 0.12) * seen * (exp(-d * d * 9000.0) + 0.12 * exp(-d * 40.0)) * (0.06 + 0.75 * s * s);
    col += pal(uHue + 0.4 + fi * 0.13) * seen * exp(-o * o * 7000.0) * (0.05 + 0.6 * uHigh * s);
  }
  return col;
}`,

    // a real 3D flight through a gyroid, a soap-film surface that never ends or repeats a wall
    cavern: `vec2 path(float z){ return vec2(0.8 * sin(z * 0.3), 0.7 * cos(z * 0.23)); }
float map(vec3 q){
  vec3 g = q * 1.6;
  float film = (abs(dot(sin(g), cos(g.zxy))) - 0.10) * 0.38;
  return max(film, 0.62 + 0.10 * uBass - length(q.xy - path(q.z)));      // a winding tunnel bored through the foam
}
vec3 emit(vec2 p){
  float z = uPhase * 1.0;
  vec3 ro = vec3(path(z), z);
  vec3 f = normalize(vec3(path(z + 1.2), z + 1.2) - ro), rt = normalize(cross(vec3(0.0, 1.0, 0.0), f)), up = cross(f, rt);
  p = rot(0.5 * sin(uPhase * 0.09)) * p;
  vec3 rd = normalize(f * 0.95 + rt * p.x + up * p.y);
  float t = 0.05, d = 0.0;
  for (int i = 0; i < 52; i++){
    d = map(ro + rd * t);
    if (d < 0.002 + 0.001 * t || t > 12.0) break;
    t += d;
  }
  if (t > 12.0) return vec3(0.0);
  vec3 q = ro + rd * t;
  vec2 e = vec2(0.008, 0.0);
  vec3 n = normalize(vec3(map(q + e.xyy) - map(q - e.xyy), map(q + e.yxy) - map(q - e.yxy), map(q + e.yyx) - map(q - e.yyx)));
  float rim = pow(1.0 - abs(dot(n, rd)), 3.0);
  float s = spec(0.04 + t * 0.075);
  float w = fract((q.z - z) * 0.5 - uPhase / TAU * 3.0 + 0.5) - 0.5;      // rings of light running away down the tunnel
  float ring = exp(-w * w * 160.0);
  float fog = exp(-t * 0.20) * smoothstep(0.1, 0.7, t);
  return pal(uHue + t * 0.11 + n.y * 0.10) * fog * (rim * (0.12 + 1.1 * s) + ring * (0.10 + 0.5 * s + 0.6 * uBeat));
}`,

    // neon maze (Truchet tiles) with pulses of current running round the bends
    maze: `vec3 emit(vec2 p){
  vec2 q = rot(uPhase * 0.04) * p * 3.2 + 3.0 * vec2(cos(uPhase * 0.06), sin(uPhase * 0.05));
  vec2 id = floor(q), f = fract(q) - 0.5;
  float flip = hash1(id) < 0.5 ? -1.0 : 1.0;
  f.x *= flip;
  vec2 c = f.x + f.y > 0.0 ? vec2(0.5) : vec2(-0.5);
  vec2 g = f - c;
  float d = abs(length(g) - 0.5);
  float a = atan(g.x, g.y) / TAU * 4.0;
  float parity = mod(id.x + id.y, 2.0) * 2.0 - 1.0;
  float run = pow(0.5 + 0.5 * cos(TAU * (a * flip * parity * 0.5 - uPhase / TAU * 3.0)), 6.0);
  float s = spec(0.05 + 0.85 * hash1(id * 1.7 + 0.3));
  float line = exp(-d * d * 1500.0) + 0.12 * exp(-d * 16.0);
  return pal(uHue + hash1(id + 9.1) * 0.35 + length(p) * 0.25) * line * (0.10 + 0.9 * s * s + run * (0.25 + uBeat));
}`,

    // peace, man
    peace: `vec3 emit(vec2 p){
  p /= 1.0 + 0.16 * uPulse + 0.18 * uBass;
  float r = length(p), u = abs(atan(p.x, -p.y)) / PI;
  float R = 0.56 + wav(u * 0.9) * 0.045;
  float d = abs(r - R);
  vec2 m = vec2(abs(p.x), p.y);
  float inside = step(r, R);
  d = min(d, mix(1.0, abs(p.x), inside));                                        // the mast
  float leg = abs(dot(m, vec2(0.7071, 0.7071)));                                 // the two arms, down at 45 degrees
  d = min(d, mix(1.0, leg, inside * step(p.y, 0.0)));
  float g = exp(-d * d * 3200.0) + 0.20 * exp(-d * 18.0);
  float cell = floor(u * 32.0) / 32.0, within = abs(fract(u * 32.0) - 0.5);
  float len = spec(cell * 0.9) * 0.45, rr = r - 0.65;
  float ray = smoothstep(0.0, 0.012, rr) * smoothstep(len + 0.012, len, rr) * smoothstep(0.5, 0.25, within);
  return hsv(uHue + r * 0.4, 0.85, 1.0) * g * (0.7 + 0.5 * uBeat) + hsv(uHue + 0.45 + cell * 0.6, 0.85, 1.0) * ray * 0.8;
}`,
  };

  /* ------------------------------------------------------------------ post */
  const POST = COMMON + `
uniform sampler2D uTex;
uniform sampler2D uPalette;    // 256x1 colour wheel; row is looked up by hue
uniform vec2  uRes;
uniform float uTime, uBeat, uEnergy, uAberr, uBloom, uWobble, uMirror, uMirrorTurn, uPalMix, uExposure, uDrop;
out vec4 outColor;

float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
float hueOf(vec3 c, float mx, float mn){
  float d = max(mx - mn, 1e-4);
  float h = mx == c.r ? (c.g - c.b) / d : mx == c.g ? 2.0 + (c.b - c.r) / d : 4.0 + (c.r - c.g) / d;
  return h / 6.0;
}

void main(){
  vec2 uv = gl_FragCoord.xy / uRes;
  float asp = uRes.x / uRes.y;
  float r = length((uv - 0.5) * vec2(asp, 1.0));

  // mirror mode: fold the finished picture, trails and all
  if (uMirror > 1.5){
    vec2 m = (uv - 0.5) * vec2(asp, 1.0);
    m = uMirror < 2.5 ? vec2(abs(m.x), m.y) : kaleido(rot(uMirrorTurn) * m, uMirror);
    uv = m / vec2(asp, 1.0) + 0.5;
  }
  vec2 c = uv - 0.5;

  // liquid wobble that swells with the music
  float w = uWobble * (0.0006 + 0.0022 * uEnergy);
  uv += w * vec2(sin(uv.y * 24.0 + uTime * 1.7), cos(uv.x * 20.0 - uTime * 1.3));

  // chromatic aberration that kicks on the beat
  vec2 off = c * (0.0025 + 0.012 * uBeat + 0.03 * uDrop) * uAberr * (0.3 + r);
  vec3 col;
  col.r = textureLod(uTex, uv + off, 0.0).r;
  col.g = textureLod(uTex, uv,       0.0).g;
  col.b = textureLod(uTex, uv - off, 0.0).b;

  // bloom from the mip chain, bright-pass only so blacks stay black
  vec3 b = textureLod(uTex, uv, 2.0).rgb * 0.45
         + textureLod(uTex, uv, 4.0).rgb * 0.55
         + textureLod(uTex, uv, 6.0).rgb * 0.70;
  b = max(b - 0.18, 0.0);
  col += b * uBloom * (0.7 + 0.5 * uBeat);

  // palette: keep each colour's brightness and purity, but look its hue up on a different colour wheel
  if (uPalMix > 0.001){
    float mx = max(col.r, max(col.g, col.b)), mn = min(col.r, min(col.g, col.b));
    float sat = (mx - mn) / max(mx, 1e-4);
    vec3 ink = textureLod(uPalette, vec2(hueOf(col, mx, mn), 0.5), 0.0).rgb;
    ink = ink * ink * 1.25;
    col = mix(col, mx * mix(vec3(dot(ink, vec3(0.333))) + 0.12, ink, min(1.0, sat * 1.4)), uPalMix);
  }

  col = 1.0 - exp(-col * 1.25 * uExposure);    // filmic-ish tonemap
  float l = dot(col, vec3(0.299, 0.587, 0.114));
  col = max(mix(vec3(l), col, 1.3), 0.0);      // richer saturation
  col = pow(col, vec3(1.08));                  // a little more contrast
  col *= smoothstep(1.05, 0.25, r);            // vignette
  col += (hash(gl_FragCoord.xy + fract(uTime)) - 0.5) / 160.0;   // dither (kills banding)
  outColor = vec4(col, 1.0);
}`;

  const emitter = (name) => EMIT_HEAD + EMITTERS[name] + EMIT_MAIN;
  return { VERT, WARP, POST, emitter, names: Object.keys(EMITTERS) };
})();
