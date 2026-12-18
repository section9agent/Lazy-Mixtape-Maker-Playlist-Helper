// The visuals that come with Lazy Mixtape Maker 6.5, made by scripts/lmm-builtins.py from its source.
// Don't edit by hand: run the script again when Lazy Mixtape Maker gets new built-in visuals.
(function (root, list) {
  if (typeof module === 'object' && module.exports) module.exports = list;
  else root.LmmBuiltinVisuals = list;
})(typeof self !== 'undefined' ? self : this, [
 {
  "id": "builtin:plasma",
  "name": "Plasma Waves",
  "kind": "shadertoy",
  "energy": "calm",
  "author": "Lazy Mixtape Maker",
  "source": "void mainImage(out vec4 O, in vec2 F){\n    vec2 uv = (F - 0.5*iResolution.xy) / iResolution.y;\n    float t = iTime * 0.4;\n    float v = sin(uv.x*6.0 + t) + sin((uv.y*5.0 + t)*1.3) + sin((uv.x+uv.y)*5.0 + t*1.7);\n    float r = length(uv*3.0 + vec2(sin(t), cos(t*0.7)));\n    v += sin(r*4.0 - t*2.0);\n    vec3 col = 0.5 + 0.5*cos(6.2831*(v*0.18 + vec3(0.0, 0.33, 0.67)) + t*0.5);\n    col *= 0.7 + 0.3*smoothstep(1.3, 0.2, length(uv));\n    O = vec4(col, 1.0);\n}\n",
  "passes": []
 },
 {
  "id": "builtin:aurora",
  "name": "Aurora",
  "kind": "shadertoy",
  "energy": "calm",
  "author": "Lazy Mixtape Maker",
  "source": "float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }\nfloat vn(vec2 p){\n    vec2 i = floor(p), f = fract(p); f = f*f*(3.0 - 2.0*f);\n    return mix(mix(h21(i), h21(i + vec2(1,0)), f.x), mix(h21(i + vec2(0,1)), h21(i + vec2(1,1)), f.x), f.y);\n}\nvoid mainImage(out vec4 O, in vec2 F){\n    vec2 uv = F / iResolution.xy;\n    float t = iTime * 0.12;\n    vec3 col = mix(vec3(0.01, 0.02, 0.06), vec3(0.02, 0.07, 0.12), uv.y);\n    for (int i = 0; i < 4; i++){\n        float fi = float(i);\n        float y = 0.45 + 0.1*fi + 0.12*sin(uv.x*(2.0 + fi) + t*(2.0 + fi) + fi*1.7) + 0.06*vn(vec2(uv.x*4.0 + t*3.0, fi*3.0));\n        float band = exp(-pow((uv.y - y) * (6.0 + 2.0*fi), 2.0));\n        vec3 tint = 0.55 + 0.45*cos(vec3(0.0, 2.0, 4.0) + fi*0.9 + 3.2);\n        col += tint * band * (0.45 - 0.07*fi) * (0.7 + 0.3*vn(vec2(uv.x*8.0 - t*5.0, fi)));\n    }\n    vec2 sp = floor(F / 3.0);\n    col += step(0.9975, h21(sp)) * (0.5 + 0.5*sin(iTime + h21(sp + 1.0)*30.0)) * smoothstep(0.55, 0.9, uv.y);\n    O = vec4(col, 1.0);\n}\n",
  "passes": []
 },
 {
  "id": "builtin:marble",
  "name": "Liquid Marble",
  "kind": "shadertoy",
  "energy": "calm",
  "author": "Lazy Mixtape Maker",
  "source": "float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }\nfloat vn(vec2 p){\n    vec2 i = floor(p), f = fract(p); f = f*f*(3.0 - 2.0*f);\n    return mix(mix(h21(i), h21(i + vec2(1,0)), f.x), mix(h21(i + vec2(0,1)), h21(i + vec2(1,1)), f.x), f.y);\n}\nfloat fbm(vec2 p){ float s = 0.0, a = 0.5; for (int i = 0; i < 5; i++){ s += a*vn(p); p = p*2.03 + 7.1; a *= 0.5; } return s; }\nvoid mainImage(out vec4 O, in vec2 F){\n    vec2 p = (F - 0.5*iResolution.xy) / iResolution.y * 2.2;\n    float t = iTime * 0.08;\n    vec2 q = vec2(fbm(p + t), fbm(p + vec2(5.2, 1.3) - t));\n    vec2 r = vec2(fbm(p + 4.0*q + vec2(1.7, 9.2) + 2.0*t), fbm(p + 4.0*q + vec2(8.3, 2.8) - 2.0*t));\n    float f = fbm(p + 4.0*r);\n    vec3 col = mix(vec3(0.05, 0.08, 0.20), vec3(0.85, 0.35, 0.55), clamp(f*f*2.4, 0.0, 1.0));\n    col = mix(col, vec3(0.95, 0.85, 0.6), clamp(length(r)*0.6 - 0.2, 0.0, 1.0)*f);\n    O = vec4(col * (0.6 + 0.8*f), 1.0);\n}\n",
  "passes": []
 },
 {
  "id": "builtin:sunset",
  "name": "Synth Sunset",
  "kind": "shadertoy",
  "energy": "mid",
  "author": "Lazy Mixtape Maker",
  "source": "void mainImage(out vec4 O, in vec2 F){\n    vec2 p = (F - 0.5*iResolution.xy) / iResolution.y;\n    float horizon = -0.05;\n    vec3 col = mix(vec3(0.99, 0.35, 0.45), vec3(0.12, 0.04, 0.30), smoothstep(horizon, 0.55, p.y));\n    float sun = smoothstep(0.31, 0.30, length(p - vec2(0.0, 0.12)));\n    float slats = step(0.0, sin(p.y*70.0 - iTime*1.5) + (0.10 - p.y)*6.0 - 0.6);\n    sun *= mix(1.0, slats, step(p.y, 0.10));\n    col = mix(col, mix(vec3(1.0, 0.45, 0.35), vec3(1.0, 0.85, 0.30), smoothstep(-0.2, 0.4, p.y)), sun);\n    if (p.y < horizon){\n        float z = 0.5 / (horizon - p.y);\n        float gx = abs(fract(p.x*z*0.8) - 0.5);\n        float gz = abs(fract(z*0.8 - iTime*0.7) - 0.5);\n        float g = max(smoothstep(0.46, 0.5, gx), smoothstep(0.46, 0.5, gz)) / (1.0 + 0.12*z);\n        col = mix(vec3(0.06, 0.0, 0.14), vec3(0.95, 0.25, 0.95), clamp(g, 0.0, 1.0));\n        col += vec3(0.6, 0.15, 0.4) * exp(-(horizon - p.y) * 18.0) * 0.5;\n    }\n    O = vec4(col, 1.0);\n}\n",
  "passes": []
 },
 {
  "id": "builtin:bars",
  "name": "Spectrum Bars",
  "kind": "shadertoy",
  "energy": "mid",
  "author": "Lazy Mixtape Maker",
  "source": "void mainImage(out vec4 O, in vec2 F){\n    vec2 uv = F / iResolution.xy;\n    float n = 48.0;\n    float i = floor(uv.x * n);\n    float fx = fract(uv.x * n);\n    float f = texture(iChannel0, vec2(pow((i + 0.5) / n, 1.6) * 0.8, 0.25)).x;\n    float h = f * 0.8 + 0.02;\n    float bar = step(uv.y, h) * step(0.12, fx) * step(fx, 0.88);\n    vec3 base = 0.5 + 0.5*cos(6.2831*(uv.x*0.6 + vec3(0.0, 0.33, 0.67)) + iTime*0.4);\n    vec3 bg = mix(vec3(0.02, 0.02, 0.06), vec3(0.08, 0.04, 0.14), uv.y);\n    vec3 col = mix(bg, base * (0.5 + 0.7*uv.y/max(h, 0.01)), bar);\n    col += base * 0.12 * smoothstep(h + 0.12, h, uv.y) * step(h, uv.y) * step(0.12, fx) * step(fx, 0.88);\n    O = vec4(col, 1.0);\n}\n",
  "passes": []
 },
 {
  "id": "builtin:tunnel",
  "name": "Neon Tunnel",
  "kind": "shadertoy",
  "energy": "high",
  "author": "Lazy Mixtape Maker",
  "source": "void mainImage(out vec4 O, in vec2 F){\n    vec2 p = (F - 0.5*iResolution.xy) / iResolution.y;\n    float bass = texture(iChannel0, vec2(0.03, 0.25)).x;\n    float r = max(length(p), 1e-3);\n    float a = atan(p.y, p.x) / 6.2831853;\n    float z = 0.35 / r;\n    float t = iTime * (0.7 + 1.5*bass);\n    float rings = smoothstep(0.30, 0.5, abs(fract(z - t) - 0.5));\n    float spokes = smoothstep(0.30, 0.5, abs(fract(a*12.0 + z*0.15 + iTime*0.05) - 0.5));\n    vec3 c1 = 0.5 + 0.5*cos(6.2831*(z*0.08 + vec3(0.0, 0.3, 0.6)) + iTime*0.3);\n    vec3 col = c1 * (0.25 + 0.9*rings) + vec3(1.0, 0.3, 0.8) * spokes * 0.35;\n    col *= smoothstep(0.0, 0.25, r) * (0.8 + 0.6*bass);\n    O = vec4(col, 1.0);\n}\n",
  "passes": []
 },
 {
  "id": "builtin:kaleido",
  "name": "Kaleido Pulse",
  "kind": "shadertoy",
  "energy": "high",
  "author": "Lazy Mixtape Maker",
  "source": "void mainImage(out vec4 O, in vec2 F){\n    vec2 p = (F - 0.5*iResolution.xy) / iResolution.y;\n    float bass = texture(iChannel0, vec2(0.04, 0.25)).x;\n    float mid  = texture(iChannel0, vec2(0.25, 0.25)).x;\n    float a = atan(p.y, p.x), r = length(p);\n    float seg = 6.2831853 / 8.0;\n    a = abs(mod(a, seg) - 0.5*seg);\n    vec2 q = r * vec2(cos(a), sin(a));\n    q *= 3.0 + 1.5*bass;\n    float t = iTime * 0.5;\n    float v = 0.0;\n    for (int i = 0; i < 4; i++){\n        q = abs(q) / dot(q, q) - vec2(0.8 + 0.1*sin(t), 0.6 + 0.1*cos(t*1.3));\n        v += length(q);\n    }\n    vec3 col = 0.5 + 0.5*cos(6.2831*(v*0.07 + mid + vec3(0.0, 0.33, 0.67)) + t);\n    col *= clamp(v*0.12, 0.2, 1.2) * (0.8 + 0.5*bass);\n    O = vec4(col, 1.0);\n}\n",
  "passes": []
 },
 {
  "id": "builtin:warp",
  "name": "Starfield Warp",
  "kind": "shadertoy",
  "energy": "high",
  "author": "Lazy Mixtape Maker",
  "source": "float h12(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }\nvoid mainImage(out vec4 O, in vec2 F){\n    vec2 p = (F - 0.5*iResolution.xy) / iResolution.y;\n    float bass = texture(iChannel0, vec2(0.03, 0.25)).x;\n    vec3 col = vec3(0.0, 0.0, 0.02);\n    for (int l = 0; l < 5; l++){\n        float fl = float(l);\n        float sc = 6.0 + fl*5.0;\n        float t = iTime * (0.25 + 0.15*fl) * (1.0 + bass);\n        float r = length(p);\n        float a = atan(p.y, p.x);\n        vec2 g = vec2(a*sc*0.5, log(r + 1e-3)*sc*0.6 - t*sc*0.9);\n        vec2 id = floor(g), f = fract(g) - 0.5;\n        float rnd = h12(id + fl*17.0);\n        float star = smoothstep(0.12*rnd + 0.02, 0.0, length(f)) * step(0.55, rnd);\n        col += star * (0.6 + 0.4*cos(vec3(0.0, 2.0, 4.0) + rnd*6.0)) * smoothstep(0.0, 0.3, r) * 1.6;\n    }\n    col += vec3(0.3, 0.2, 0.9) * bass * 0.25 * smoothstep(0.7, 0.0, length(p));\n    O = vec4(col, 1.0);\n}\n",
  "passes": []
 },
 {
  "id": "milk:dancer-eos-glowsticks-v2-04-music-minimal-ghosts",
  "name": "EoS - glowsticks v2 04 music minimal - ghosts",
  "kind": "milkdrop",
  "energy": "high",
  "author": "EoS",
  "category": "Dancer"
 },
 {
  "id": "milk:dancer-eos-flexi-glowsticks-v2-05-and-proton-lights-krash-s",
  "name": "EoS + flexi - glowsticks v2 05 and proton lights (+Krash'…",
  "kind": "milkdrop",
  "energy": "high",
  "author": "EoS + flexi",
  "category": "Dancer"
 },
 {
  "id": "milk:dancer-evet-eos-glowsticks-vs-gold-lust",
  "name": "EVET + EoS - glowsticks vs Gold Lust",
  "kind": "milkdrop",
  "energy": "high",
  "author": "EVET + EoS",
  "category": "Dancer"
 },
 {
  "id": "milk:dancer-shifter-urchin",
  "name": "shifter - urchin",
  "kind": "milkdrop",
  "energy": "high",
  "author": "shifter",
  "category": "Dancer"
 },
 {
  "id": "milk:dancer-tripgnosis-firesticks-isosceles-edit03",
  "name": "Tripgnosis - Firesticks",
  "kind": "milkdrop",
  "energy": "high",
  "author": "Tripgnosis",
  "category": "Dancer"
 },
 {
  "id": "milk:dancer-eos-phat-vacuum-deification",
  "name": "EoS + Phat - vacuum deification",
  "kind": "milkdrop",
  "energy": "high",
  "author": "EoS + Phat",
  "category": "Dancer"
 },
 {
  "id": "milk:drawing-shifter-flexi-liquid-circuitry-from-the-hive-nz-phuq",
  "name": "shifter + Flexi - liquid circuitry from the hive",
  "kind": "milkdrop",
  "energy": "calm",
  "author": "shifter + Flexi",
  "category": "Drawing"
 },
 {
  "id": "milk:drawing-the-point-of-life-is-scintillations-and-shinies-and",
  "name": "the point of life is scintillations and shinies and flash…",
  "kind": "milkdrop",
  "energy": "calm",
  "author": "the point of life is scintillations and shinies and flashies dumb followed by as little rest as possible",
  "category": "Drawing"
 },
 {
  "id": "milk:drawing-suksma-chemosynthetic-nosferatu-automating-transform",
  "name": "suksma - chemosynthetic nosferatu - automating transforma…",
  "kind": "milkdrop",
  "energy": "calm",
  "author": "suksma",
  "category": "Drawing"
 },
 {
  "id": "milk:drawing-tripgnosis-astral-calculations",
  "name": "Tripgnosis - Astral Calculations",
  "kind": "milkdrop",
  "energy": "calm",
  "author": "Tripgnosis",
  "category": "Drawing"
 },
 {
  "id": "milk:drawing-zylot-paint-spill-music-reactive-paint-mix-nz-awful",
  "name": "Zylot - Paint Spill (Music Reactive Paint Mix)",
  "kind": "milkdrop",
  "energy": "calm",
  "author": "Zylot",
  "category": "Drawing"
 },
 {
  "id": "milk:drawing-to-know-the-reason-i-am-trapped-is-my-own-weakness-a",
  "name": "to know the reason i am trapped is my own weakness and fe…",
  "kind": "milkdrop",
  "energy": "calm",
  "author": "to know the reason i am trapped is my own weakness and fear",
  "category": "Drawing"
 },
 {
  "id": "milk:fractal-amandio-c-new-life-a",
  "name": "amandio c - new life a",
  "kind": "milkdrop",
  "energy": "mid",
  "author": "amandio c",
  "category": "Fractal"
 },
 {
  "id": "milk:fractal-suksma-international-political-bargaining-chips-isos",
  "name": "suksma - international political bargaining chips",
  "kind": "milkdrop",
  "energy": "mid",
  "author": "suksma",
  "category": "Fractal"
 },
 {
  "id": "milk:fractal-flexi-stahlregen-jewelry-tiles",
  "name": "flexi + stahlregen - jewelry tiles",
  "kind": "milkdrop",
  "energy": "mid",
  "author": "flexi + stahlregen",
  "category": "Fractal"
 },
 {
  "id": "milk:fractal-lux-sick-ii",
  "name": "LuX - Sick II",
  "kind": "milkdrop",
  "energy": "mid",
  "author": "LuX",
  "category": "Fractal"
 },
 {
  "id": "milk:fractal-yin-354-chromatron-oldschool-remix",
  "name": "yin - 354 - Chromatron (oldschool remix)",
  "kind": "milkdrop",
  "energy": "mid",
  "author": "yin",
  "category": "Fractal"
 },
 {
  "id": "milk:fractal-stahlregen-eos-geiss-rovastar-illusion-krash-rozzor",
  "name": "Stahlregen & EoS + Geiss + Rovastar + Illusion + Krash +…",
  "kind": "milkdrop",
  "energy": "mid",
  "author": "Stahlregen & EoS + Geiss + Rovastar + Illusion + Krash + Rozzor",
  "category": "Fractal"
 },
 {
  "id": "milk:geometric-idiot-great-tulip-majesty-txtr-wrap",
  "name": "idiot - Great Tulip Majesty (txtr wrap)",
  "kind": "milkdrop",
  "energy": "mid",
  "author": "idiot",
  "category": "Geometric"
 },
 {
  "id": "milk:geometric-martin-n-adamfx-hardcore-mix-collision-in-myself-f",
  "name": "Martin n AdamFX - Hardcore Mix Collision in Myself Ft - F…",
  "kind": "milkdrop",
  "energy": "mid",
  "author": "Martin n AdamFX",
  "category": "Geometric"
 },
 {
  "id": "milk:geometric-yin-362-organic-circuits-beat-zoom",
  "name": "yin - 362 - Organic circuits (beat zoom)",
  "kind": "milkdrop",
  "energy": "mid",
  "author": "yin",
  "category": "Geometric"
 },
 {
  "id": "milk:geometric-shifter-spun-sugar-nz",
  "name": "shifter - spun sugar",
  "kind": "milkdrop",
  "energy": "mid",
  "author": "shifter",
  "category": "Geometric"
 },
 {
  "id": "milk:geometric-orb-eat-me",
  "name": "ORB - Eat me",
  "kind": "milkdrop",
  "energy": "mid",
  "author": "ORB",
  "category": "Geometric"
 },
 {
  "id": "milk:geometric-inside-a-black-whole-adamfx-2-martin-another-kind",
  "name": "Inside A Black Whole AdamFX 2 martin - another kind of gr…",
  "kind": "milkdrop",
  "energy": "mid",
  "author": "Inside A Black Whole AdamFX 2 martin",
  "category": "Geometric"
 },
 {
  "id": "milk:hypnotic-martin-ghost-city-bipolar-alien-composite",
  "name": "martin - ghost city [bipolar alien composite]",
  "kind": "milkdrop",
  "energy": "calm",
  "author": "martin",
  "category": "Hypnotic"
 },
 {
  "id": "milk:hypnotic-greatwho-flexi-lasershow-bipolar-metabolism-rgb-gri",
  "name": "GreatWho + Flexi - Lasershow [bipolar metabolism RGB grind]",
  "kind": "milkdrop",
  "energy": "calm",
  "author": "GreatWho + Flexi",
  "category": "Hypnotic"
 },
 {
  "id": "milk:hypnotic-tonymilkdrop-nuclear-flexi-help-out-alien-complex-i",
  "name": "TonyMilkdrop - Nuclear [Flexi - help out + alien complex]",
  "kind": "milkdrop",
  "energy": "calm",
  "author": "TonyMilkdrop",
  "category": "Hypnotic"
 },
 {
  "id": "milk:hypnotic-stahlregen-flexi-goody-martin-others-frosted-mosaik",
  "name": "stahlregen + flexi + goody + martin + others - frosted mo…",
  "kind": "milkdrop",
  "energy": "calm",
  "author": "stahlregen + flexi + goody + martin + others",
  "category": "Hypnotic"
 },
 {
  "id": "milk:hypnotic-amandio-c-flexi-op-illusions-random1",
  "name": "amandio c, flexi - Op illusions - random1",
  "kind": "milkdrop",
  "energy": "calm",
  "author": "amandio c, flexi",
  "category": "Hypnotic"
 },
 {
  "id": "milk:hypnotic-zylot-paint-spill-music-reactive-paint-mix-nz-throt",
  "name": "Zylot - Paint Spill (Music Reactive Paint Mix)",
  "kind": "milkdrop",
  "energy": "calm",
  "author": "Zylot",
  "category": "Hypnotic"
 },
 {
  "id": "milk:particles-flexi-space-voyage-organic-aftermath-2",
  "name": "Flexi - space voyage [organic aftermath 2]",
  "kind": "milkdrop",
  "energy": "high",
  "author": "Flexi",
  "category": "Particles"
 },
 {
  "id": "milk:particles-martin-pixies-party-hakan-mash-up-6-13",
  "name": "Martin - Pixies Party (Hakan mash-up) 6-13",
  "kind": "milkdrop",
  "energy": "high",
  "author": "Martin",
  "category": "Particles"
 },
 {
  "id": "milk:particles-eos-pointfield-09-the-gases-beyond-85",
  "name": "EoS - pointfield 09 the gases beyond 85",
  "kind": "milkdrop",
  "energy": "high",
  "author": "EoS",
  "category": "Particles"
 },
 {
  "id": "milk:particles-waltra-fractal-inferno",
  "name": "Waltra - Fractal Inferno",
  "kind": "milkdrop",
  "energy": "high",
  "author": "Waltra",
  "category": "Particles"
 },
 {
  "id": "milk:particles-undulate-harque-brit-tlee",
  "name": "undulate harque - brit tlee",
  "kind": "milkdrop",
  "energy": "high",
  "author": "undulate harque",
  "category": "Particles"
 },
 {
  "id": "milk:particles-yin-315-ocean-of-light-yo-im-peakin-yo-eos-phat",
  "name": "yin - 315 - Ocean of Light (yo im peakin yo EoS-Phat)",
  "kind": "milkdrop",
  "energy": "high",
  "author": "yin",
  "category": "Particles"
 },
 {
  "id": "milk:reaction-suksma-but-we-re-all-repeating-ourselves",
  "name": "suksma - but we're all repeating ourselves",
  "kind": "milkdrop",
  "energy": "mid",
  "author": "suksma",
  "category": "Reaction"
 },
 {
  "id": "milk:reaction-luxxx-hollow-diffusion-source-iii",
  "name": "LuxXx - Hollow Diffusion Source III",
  "kind": "milkdrop",
  "energy": "mid",
  "author": "LuxXx",
  "category": "Reaction"
 },
 {
  "id": "milk:reaction-shifter-spincycle-remix-love-at-home-q-load-nz",
  "name": "shifter - spincycle(remix) - love at home - q load nz",
  "kind": "milkdrop",
  "energy": "mid",
  "author": "shifter",
  "category": "Reaction"
 },
 {
  "id": "milk:reaction-stahlregen-flexi-geiss-tiger-no5-mashup-16-random-t",
  "name": "stahlregen & flexi + geiss - tiger no5 (mashup 16 - rando…",
  "kind": "milkdrop",
  "energy": "mid",
  "author": "stahlregen & flexi + geiss",
  "category": "Reaction"
 },
 {
  "id": "milk:reaction-rovastar-harlequin-s-fractal-encounter-sth-dedicati",
  "name": "Rovastar - Harlequin's Fractal Encounter - sth dedicating…",
  "kind": "milkdrop",
  "energy": "mid",
  "author": "Rovastar",
  "category": "Reaction"
 },
 {
  "id": "milk:reaction-new-adam-master-mashup-fx-2-geiss-reaction-diffusio",
  "name": "NeW Adam Master Mashup FX 2 Geiss - Reaction Diffusion 34…",
  "kind": "milkdrop",
  "energy": "mid",
  "author": "NeW Adam Master Mashup FX 2 Geiss",
  "category": "Reaction"
 },
 {
  "id": "milk:sparkle-suksma-god-might-as-well2-rst-jaw-complex-roam3",
  "name": "suksma - god might as well2 - rst jaw complex roam3",
  "kind": "milkdrop",
  "energy": "high",
  "author": "suksma",
  "category": "Sparkle"
 },
 {
  "id": "milk:sparkle-royal-mashup-255-isosceles-edit",
  "name": "$$$ Royal - Mashup (255)",
  "kind": "milkdrop",
  "energy": "high",
  "author": "$$$ Royal",
  "category": "Sparkle"
 },
 {
  "id": "milk:sparkle-martin-golden-mirror",
  "name": "martin - golden mirror",
  "kind": "milkdrop",
  "energy": "high",
  "author": "martin",
  "category": "Sparkle"
 },
 {
  "id": "milk:sparkle-phat-eos-bass-responce-red-movements-disorienting-ne",
  "name": "phat + EoS - Bass responce Red Movements Disorienting neb…",
  "kind": "milkdrop",
  "energy": "high",
  "author": "phat + EoS",
  "category": "Sparkle"
 },
 {
  "id": "milk:sparkle-ougiel-floutest-biohazmat-roam3-all-you-see-is-black",
  "name": "ougiel - floutest biohazmat roam3 all you see is black an…",
  "kind": "milkdrop",
  "energy": "high",
  "author": "ougiel",
  "category": "Sparkle"
 },
 {
  "id": "milk:sparkle-stahlregen-bdrv-fishbrain-flexi-geiss-shifter-starcr",
  "name": "Stahlregen & bdrv + fiSHbRAiN + flexi + Geiss + shifter…",
  "kind": "milkdrop",
  "energy": "high",
  "author": "Stahlregen & bdrv + fiSHbRAiN + flexi + Geiss + shifter",
  "category": "Sparkle"
 },
 {
  "id": "milk:supernova-suksma-dark-one-clouds-simple-embellishment-of-the",
  "name": "suksma - Dark One - Clouds - simple embellishment of the…",
  "kind": "milkdrop",
  "energy": "high",
  "author": "suksma",
  "category": "Supernova"
 },
 {
  "id": "milk:supernova-greatwho-martin-flexi-lasershow-sparky-kaleidoscop",
  "name": "GreatWho + Martin + Flexi - Lasershow [sparky kaleidoscope]",
  "kind": "milkdrop",
  "energy": "high",
  "author": "GreatWho + Martin + Flexi",
  "category": "Supernova"
 },
 {
  "id": "milk:supernova-eos-spark-b",
  "name": "EoS - spark B",
  "kind": "milkdrop",
  "energy": "high",
  "author": "EoS",
  "category": "Supernova"
 },
 {
  "id": "milk:supernova-royal-mashup-341",
  "name": "$$$ Royal - Mashup (341)",
  "kind": "milkdrop",
  "energy": "high",
  "author": "$$$ Royal",
  "category": "Supernova"
 },
 {
  "id": "milk:supernova-fishbrain-planet-x-phat-eos-influx-gravity-well-mi",
  "name": "fiShbRaiN - planet x Phat+EoS inFlux gravity well mix (xb…",
  "kind": "milkdrop",
  "energy": "high",
  "author": "fiShbRaiN",
  "category": "Supernova"
 },
 {
  "id": "milk:supernova-rocke-personal-comet",
  "name": "Rocke - Personal Comet",
  "kind": "milkdrop",
  "energy": "high",
  "author": "Rocke",
  "category": "Supernova"
 },
 {
  "id": "milk:waveform-illusion-rovastar-dotty-mad-space-jelly",
  "name": "Illusion & Rovastar - Dotty Mad Space (Jelly)",
  "kind": "milkdrop",
  "energy": "calm",
  "author": "Illusion & Rovastar",
  "category": "Waveform"
 },
 {
  "id": "milk:waveform-evet-3d-paint-splashes",
  "name": "EVET - 3D Paint Splashes",
  "kind": "milkdrop",
  "energy": "calm",
  "author": "EVET",
  "category": "Waveform"
 },
 {
  "id": "milk:waveform-shifter-lattice-eclipse-phat-eos-more-color-mix-v2",
  "name": "shifter - lattice (eclipse) Phat + EoS more color mix v2",
  "kind": "milkdrop",
  "energy": "calm",
  "author": "shifter",
  "category": "Waveform"
 },
 {
  "id": "milk:waveform-fumbling-foo-flexi-martin-orb-star-forge-v14d",
  "name": "Fumbling Foo & Flexi, Martin, Orb - Star Forge v14d",
  "kind": "milkdrop",
  "energy": "calm",
  "author": "Fumbling_Foo & Flexi, Martin, Orb",
  "category": "Waveform"
 },
 {
  "id": "milk:waveform-flexi-stahlregen-geiss-tobias-wolfboi-space-gelatin",
  "name": "flexi, stahlregen, geiss + tobias wolfboi - space gelatin…",
  "kind": "milkdrop",
  "energy": "calm",
  "author": "flexi, stahlregen, geiss + tobias wolfboi",
  "category": "Waveform"
 },
 {
  "id": "milk:waveform-geiss-iris-storm-greyed-out-options",
  "name": "Geiss - Iris Storm - greyed-out options",
  "kind": "milkdrop",
  "energy": "calm",
  "author": "Geiss",
  "category": "Waveform"
 },
 {
  "id": "vlm:1-1",
  "name": "VLM Bank 1 · Effect 1",
  "kind": "jaguar",
  "energy": "mid",
  "author": "Jeff Minter",
  "category": "Bank 1"
 },
 {
  "id": "vlm:1-2",
  "name": "VLM Bank 1 · Effect 2",
  "kind": "jaguar",
  "energy": "mid",
  "author": "Jeff Minter",
  "category": "Bank 1"
 },
 {
  "id": "vlm:1-3",
  "name": "VLM Bank 1 · Effect 3",
  "kind": "jaguar",
  "energy": "mid",
  "author": "Jeff Minter",
  "category": "Bank 1"
 },
 {
  "id": "vlm:1-4",
  "name": "VLM Bank 1 · Effect 4",
  "kind": "jaguar",
  "energy": "mid",
  "author": "Jeff Minter",
  "category": "Bank 1"
 },
 {
  "id": "vlm:1-5",
  "name": "VLM Bank 1 · Effect 5",
  "kind": "jaguar",
  "energy": "mid",
  "author": "Jeff Minter",
  "category": "Bank 1"
 },
 {
  "id": "vlm:1-6",
  "name": "VLM Bank 1 · Effect 6",
  "kind": "jaguar",
  "energy": "mid",
  "author": "Jeff Minter",
  "category": "Bank 1"
 },
 {
  "id": "vlm:1-7",
  "name": "VLM Bank 1 · Effect 7",
  "kind": "jaguar",
  "energy": "mid",
  "author": "Jeff Minter",
  "category": "Bank 1"
 },
 {
  "id": "vlm:1-8",
  "name": "VLM Bank 1 · Effect 8",
  "kind": "jaguar",
  "energy": "mid",
  "author": "Jeff Minter",
  "category": "Bank 1"
 },
 {
  "id": "vlm:1-9",
  "name": "VLM Bank 1 · Effect 9",
  "kind": "jaguar",
  "energy": "mid",
  "author": "Jeff Minter",
  "category": "Bank 1"
 },
 {
  "id": "vlm:2-1",
  "name": "VLM Bank 2 · Effect 1",
  "kind": "jaguar",
  "energy": "high",
  "author": "Jeff Minter",
  "category": "Bank 2"
 },
 {
  "id": "vlm:2-2",
  "name": "VLM Bank 2 · Effect 2",
  "kind": "jaguar",
  "energy": "high",
  "author": "Jeff Minter",
  "category": "Bank 2"
 },
 {
  "id": "vlm:2-3",
  "name": "VLM Bank 2 · Effect 3",
  "kind": "jaguar",
  "energy": "high",
  "author": "Jeff Minter",
  "category": "Bank 2"
 },
 {
  "id": "vlm:2-4",
  "name": "VLM Bank 2 · Effect 4",
  "kind": "jaguar",
  "energy": "high",
  "author": "Jeff Minter",
  "category": "Bank 2"
 },
 {
  "id": "vlm:2-5",
  "name": "VLM Bank 2 · Effect 5",
  "kind": "jaguar",
  "energy": "high",
  "author": "Jeff Minter",
  "category": "Bank 2"
 },
 {
  "id": "vlm:2-6",
  "name": "VLM Bank 2 · Effect 6",
  "kind": "jaguar",
  "energy": "high",
  "author": "Jeff Minter",
  "category": "Bank 2"
 },
 {
  "id": "vlm:2-7",
  "name": "VLM Bank 2 · Effect 7",
  "kind": "jaguar",
  "energy": "high",
  "author": "Jeff Minter",
  "category": "Bank 2"
 },
 {
  "id": "vlm:2-8",
  "name": "VLM Bank 2 · Effect 8",
  "kind": "jaguar",
  "energy": "high",
  "author": "Jeff Minter",
  "category": "Bank 2"
 },
 {
  "id": "vlm:2-9",
  "name": "VLM Bank 2 · Effect 9",
  "kind": "jaguar",
  "energy": "high",
  "author": "Jeff Minter",
  "category": "Bank 2"
 },
 {
  "id": "vlm:3-1",
  "name": "VLM Bank 3 · Effect 1",
  "kind": "jaguar",
  "energy": "mid",
  "author": "Jeff Minter",
  "category": "Bank 3"
 },
 {
  "id": "vlm:3-2",
  "name": "VLM Bank 3 · Effect 2",
  "kind": "jaguar",
  "energy": "mid",
  "author": "Jeff Minter",
  "category": "Bank 3"
 },
 {
  "id": "vlm:3-3",
  "name": "VLM Bank 3 · Effect 3",
  "kind": "jaguar",
  "energy": "mid",
  "author": "Jeff Minter",
  "category": "Bank 3"
 },
 {
  "id": "vlm:3-4",
  "name": "VLM Bank 3 · Effect 4",
  "kind": "jaguar",
  "energy": "mid",
  "author": "Jeff Minter",
  "category": "Bank 3"
 },
 {
  "id": "vlm:3-5",
  "name": "VLM Bank 3 · Effect 5",
  "kind": "jaguar",
  "energy": "mid",
  "author": "Jeff Minter",
  "category": "Bank 3"
 },
 {
  "id": "vlm:3-6",
  "name": "VLM Bank 3 · Effect 6",
  "kind": "jaguar",
  "energy": "mid",
  "author": "Jeff Minter",
  "category": "Bank 3"
 },
 {
  "id": "vlm:3-7",
  "name": "VLM Bank 3 · Effect 7",
  "kind": "jaguar",
  "energy": "mid",
  "author": "Jeff Minter",
  "category": "Bank 3"
 },
 {
  "id": "vlm:3-8",
  "name": "VLM Bank 3 · Effect 8",
  "kind": "jaguar",
  "energy": "mid",
  "author": "Jeff Minter",
  "category": "Bank 3"
 },
 {
  "id": "vlm:3-9",
  "name": "VLM Bank 3 · Effect 9",
  "kind": "jaguar",
  "energy": "mid",
  "author": "Jeff Minter",
  "category": "Bank 3"
 },
 {
  "id": "vlm:4-1",
  "name": "VLM Bank 4 · Effect 1",
  "kind": "jaguar",
  "energy": "high",
  "author": "Jeff Minter",
  "category": "Bank 4"
 },
 {
  "id": "vlm:4-2",
  "name": "VLM Bank 4 · Effect 2",
  "kind": "jaguar",
  "energy": "high",
  "author": "Jeff Minter",
  "category": "Bank 4"
 },
 {
  "id": "vlm:4-3",
  "name": "VLM Bank 4 · Effect 3",
  "kind": "jaguar",
  "energy": "high",
  "author": "Jeff Minter",
  "category": "Bank 4"
 },
 {
  "id": "vlm:4-4",
  "name": "VLM Bank 4 · Effect 4",
  "kind": "jaguar",
  "energy": "high",
  "author": "Jeff Minter",
  "category": "Bank 4"
 },
 {
  "id": "vlm:4-5",
  "name": "VLM Bank 4 · Effect 5",
  "kind": "jaguar",
  "energy": "high",
  "author": "Jeff Minter",
  "category": "Bank 4"
 },
 {
  "id": "vlm:4-6",
  "name": "VLM Bank 4 · Effect 6",
  "kind": "jaguar",
  "energy": "high",
  "author": "Jeff Minter",
  "category": "Bank 4"
 },
 {
  "id": "vlm:4-7",
  "name": "VLM Bank 4 · Effect 7",
  "kind": "jaguar",
  "energy": "high",
  "author": "Jeff Minter",
  "category": "Bank 4"
 },
 {
  "id": "vlm:4-8",
  "name": "VLM Bank 4 · Effect 8",
  "kind": "jaguar",
  "energy": "high",
  "author": "Jeff Minter",
  "category": "Bank 4"
 },
 {
  "id": "vlm:4-9",
  "name": "VLM Bank 4 · Effect 9",
  "kind": "jaguar",
  "energy": "high",
  "author": "Jeff Minter",
  "category": "Bank 4"
 },
 {
  "id": "vlm:5-1",
  "name": "VLM Bank 5 · Effect 1",
  "kind": "jaguar",
  "energy": "mid",
  "author": "Jeff Minter",
  "category": "Bank 5"
 },
 {
  "id": "vlm:5-2",
  "name": "VLM Bank 5 · Effect 2",
  "kind": "jaguar",
  "energy": "mid",
  "author": "Jeff Minter",
  "category": "Bank 5"
 },
 {
  "id": "vlm:5-3",
  "name": "VLM Bank 5 · Effect 3",
  "kind": "jaguar",
  "energy": "mid",
  "author": "Jeff Minter",
  "category": "Bank 5"
 },
 {
  "id": "vlm:5-4",
  "name": "VLM Bank 5 · Effect 4",
  "kind": "jaguar",
  "energy": "mid",
  "author": "Jeff Minter",
  "category": "Bank 5"
 },
 {
  "id": "vlm:5-5",
  "name": "VLM Bank 5 · Effect 5",
  "kind": "jaguar",
  "energy": "mid",
  "author": "Jeff Minter",
  "category": "Bank 5"
 },
 {
  "id": "vlm:5-6",
  "name": "VLM Bank 5 · Effect 6",
  "kind": "jaguar",
  "energy": "mid",
  "author": "Jeff Minter",
  "category": "Bank 5"
 },
 {
  "id": "vlm:5-7",
  "name": "VLM Bank 5 · Effect 7",
  "kind": "jaguar",
  "energy": "mid",
  "author": "Jeff Minter",
  "category": "Bank 5"
 },
 {
  "id": "vlm:5-8",
  "name": "VLM Bank 5 · Effect 8",
  "kind": "jaguar",
  "energy": "mid",
  "author": "Jeff Minter",
  "category": "Bank 5"
 },
 {
  "id": "vlm:5-9",
  "name": "VLM Bank 5 · Effect 9",
  "kind": "jaguar",
  "energy": "mid",
  "author": "Jeff Minter",
  "category": "Bank 5"
 },
 {
  "id": "vlm:6-1",
  "name": "VLM Bank 6 · Effect 1",
  "kind": "jaguar",
  "energy": "high",
  "author": "Jeff Minter",
  "category": "Bank 6"
 },
 {
  "id": "vlm:6-2",
  "name": "VLM Bank 6 · Effect 2",
  "kind": "jaguar",
  "energy": "high",
  "author": "Jeff Minter",
  "category": "Bank 6"
 },
 {
  "id": "vlm:6-3",
  "name": "VLM Bank 6 · Effect 3",
  "kind": "jaguar",
  "energy": "high",
  "author": "Jeff Minter",
  "category": "Bank 6"
 },
 {
  "id": "vlm:6-4",
  "name": "VLM Bank 6 · Effect 4",
  "kind": "jaguar",
  "energy": "high",
  "author": "Jeff Minter",
  "category": "Bank 6"
 },
 {
  "id": "vlm:6-5",
  "name": "VLM Bank 6 · Effect 5",
  "kind": "jaguar",
  "energy": "high",
  "author": "Jeff Minter",
  "category": "Bank 6"
 },
 {
  "id": "vlm:6-6",
  "name": "VLM Bank 6 · Effect 6",
  "kind": "jaguar",
  "energy": "high",
  "author": "Jeff Minter",
  "category": "Bank 6"
 },
 {
  "id": "vlm:6-7",
  "name": "VLM Bank 6 · Effect 7",
  "kind": "jaguar",
  "energy": "high",
  "author": "Jeff Minter",
  "category": "Bank 6"
 },
 {
  "id": "vlm:6-8",
  "name": "VLM Bank 6 · Effect 8",
  "kind": "jaguar",
  "energy": "high",
  "author": "Jeff Minter",
  "category": "Bank 6"
 },
 {
  "id": "vlm:6-9",
  "name": "VLM Bank 6 · Effect 9",
  "kind": "jaguar",
  "energy": "high",
  "author": "Jeff Minter",
  "category": "Bank 6"
 },
 {
  "id": "vlm:7-1",
  "name": "VLM Bank 7 · Effect 1",
  "kind": "jaguar",
  "energy": "calm",
  "author": "Jeff Minter",
  "category": "Bank 7"
 },
 {
  "id": "vlm:7-2",
  "name": "VLM Bank 7 · Effect 2",
  "kind": "jaguar",
  "energy": "calm",
  "author": "Jeff Minter",
  "category": "Bank 7"
 },
 {
  "id": "vlm:7-3",
  "name": "VLM Bank 7 · Effect 3",
  "kind": "jaguar",
  "energy": "calm",
  "author": "Jeff Minter",
  "category": "Bank 7"
 },
 {
  "id": "vlm:7-4",
  "name": "VLM Bank 7 · Effect 4",
  "kind": "jaguar",
  "energy": "calm",
  "author": "Jeff Minter",
  "category": "Bank 7"
 },
 {
  "id": "vlm:7-5",
  "name": "VLM Bank 7 · Effect 5",
  "kind": "jaguar",
  "energy": "calm",
  "author": "Jeff Minter",
  "category": "Bank 7"
 },
 {
  "id": "vlm:7-6",
  "name": "VLM Bank 7 · Effect 6",
  "kind": "jaguar",
  "energy": "calm",
  "author": "Jeff Minter",
  "category": "Bank 7"
 },
 {
  "id": "vlm:7-7",
  "name": "VLM Bank 7 · Effect 7",
  "kind": "jaguar",
  "energy": "calm",
  "author": "Jeff Minter",
  "category": "Bank 7"
 },
 {
  "id": "vlm:7-8",
  "name": "VLM Bank 7 · Effect 8",
  "kind": "jaguar",
  "energy": "calm",
  "author": "Jeff Minter",
  "category": "Bank 7"
 },
 {
  "id": "vlm:7-9",
  "name": "VLM Bank 7 · Effect 9",
  "kind": "jaguar",
  "energy": "calm",
  "author": "Jeff Minter",
  "category": "Bank 7"
 },
 {
  "id": "vlm:8-1",
  "name": "VLM Bank 8 · Effect 1",
  "kind": "jaguar",
  "energy": "mid",
  "author": "Jeff Minter",
  "category": "Bank 8"
 },
 {
  "id": "vlm:8-2",
  "name": "VLM Bank 8 · Effect 2",
  "kind": "jaguar",
  "energy": "mid",
  "author": "Jeff Minter",
  "category": "Bank 8"
 },
 {
  "id": "vlm:8-3",
  "name": "VLM Bank 8 · Effect 3",
  "kind": "jaguar",
  "energy": "mid",
  "author": "Jeff Minter",
  "category": "Bank 8"
 },
 {
  "id": "vlm:8-4",
  "name": "VLM Bank 8 · Effect 4",
  "kind": "jaguar",
  "energy": "mid",
  "author": "Jeff Minter",
  "category": "Bank 8"
 },
 {
  "id": "vlm:8-5",
  "name": "VLM Bank 8 · Effect 5",
  "kind": "jaguar",
  "energy": "mid",
  "author": "Jeff Minter",
  "category": "Bank 8"
 },
 {
  "id": "vlm:8-6",
  "name": "VLM Bank 8 · Effect 6",
  "kind": "jaguar",
  "energy": "mid",
  "author": "Jeff Minter",
  "category": "Bank 8"
 },
 {
  "id": "vlm:8-7",
  "name": "VLM Bank 8 · Effect 7",
  "kind": "jaguar",
  "energy": "mid",
  "author": "Jeff Minter",
  "category": "Bank 8"
 },
 {
  "id": "vlm:8-8",
  "name": "VLM Bank 8 · Effect 8",
  "kind": "jaguar",
  "energy": "mid",
  "author": "Jeff Minter",
  "category": "Bank 8"
 },
 {
  "id": "vlm:8-9",
  "name": "VLM Bank 8 · Effect 9",
  "kind": "jaguar",
  "energy": "mid",
  "author": "Jeff Minter",
  "category": "Bank 8"
 },
 {
  "id": "vlm:9-1",
  "name": "VLM Bank 9 · Effect 1",
  "kind": "jaguar",
  "energy": "high",
  "author": "Jeff Minter",
  "category": "Bank 9"
 },
 {
  "id": "vlm:9-2",
  "name": "VLM Bank 9 · Effect 2",
  "kind": "jaguar",
  "energy": "high",
  "author": "Jeff Minter",
  "category": "Bank 9"
 },
 {
  "id": "vlm:9-3",
  "name": "VLM Bank 9 · Effect 3",
  "kind": "jaguar",
  "energy": "high",
  "author": "Jeff Minter",
  "category": "Bank 9"
 },
 {
  "id": "vlm:9-4",
  "name": "VLM Bank 9 · Effect 4",
  "kind": "jaguar",
  "energy": "high",
  "author": "Jeff Minter",
  "category": "Bank 9"
 },
 {
  "id": "vlm:9-5",
  "name": "VLM Bank 9 · Effect 5",
  "kind": "jaguar",
  "energy": "high",
  "author": "Jeff Minter",
  "category": "Bank 9"
 },
 {
  "id": "vlm:9-6",
  "name": "VLM Bank 9 · Effect 6",
  "kind": "jaguar",
  "energy": "high",
  "author": "Jeff Minter",
  "category": "Bank 9"
 },
 {
  "id": "vlm:9-7",
  "name": "VLM Bank 9 · Effect 7",
  "kind": "jaguar",
  "energy": "high",
  "author": "Jeff Minter",
  "category": "Bank 9"
 },
 {
  "id": "vlm:9-8",
  "name": "VLM Bank 9 · Effect 8",
  "kind": "jaguar",
  "energy": "high",
  "author": "Jeff Minter",
  "category": "Bank 9"
 },
 {
  "id": "vlm:9-9",
  "name": "VLM Bank 9 · Effect 9",
  "kind": "jaguar",
  "energy": "high",
  "author": "Jeff Minter",
  "category": "Bank 9"
 },
 {
  "id": "vlm:10-1",
  "name": "VLM Bank 10 · Effect 1 (hidden)",
  "kind": "jaguar",
  "energy": "calm",
  "author": "Jeff Minter",
  "category": "Bank 10"
 },
 {
  "id": "vlm:10-2",
  "name": "VLM Bank 10 · Effect 2 (hidden)",
  "kind": "jaguar",
  "energy": "calm",
  "author": "Jeff Minter",
  "category": "Bank 10"
 },
 {
  "id": "vlm:10-3",
  "name": "VLM Bank 10 · Effect 3 (hidden)",
  "kind": "jaguar",
  "energy": "calm",
  "author": "Jeff Minter",
  "category": "Bank 10"
 },
 {
  "id": "vlm:10-4",
  "name": "VLM Bank 10 · Effect 4 (hidden)",
  "kind": "jaguar",
  "energy": "calm",
  "author": "Jeff Minter",
  "category": "Bank 10"
 },
 {
  "id": "vlm:10-5",
  "name": "VLM Bank 10 · Effect 5 (hidden)",
  "kind": "jaguar",
  "energy": "calm",
  "author": "Jeff Minter",
  "category": "Bank 10"
 },
 {
  "id": "vlm:10-6",
  "name": "VLM Bank 10 · Effect 6 (hidden)",
  "kind": "jaguar",
  "energy": "calm",
  "author": "Jeff Minter",
  "category": "Bank 10"
 },
 {
  "id": "vlm:10-7",
  "name": "VLM Bank 10 · Effect 7 (hidden)",
  "kind": "jaguar",
  "energy": "calm",
  "author": "Jeff Minter",
  "category": "Bank 10"
 },
 {
  "id": "vlm:10-8",
  "name": "VLM Bank 10 · Effect 8 (hidden)",
  "kind": "jaguar",
  "energy": "calm",
  "author": "Jeff Minter",
  "category": "Bank 10"
 },
 {
  "id": "vlm:10-9",
  "name": "VLM Bank 10 · Effect 9 (hidden)",
  "kind": "jaguar",
  "energy": "calm",
  "author": "Jeff Minter",
  "category": "Bank 10"
 }
]);
