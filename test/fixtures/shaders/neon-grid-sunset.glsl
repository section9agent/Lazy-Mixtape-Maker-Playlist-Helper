// Neon Grid Sunset - a synthwave sun over a scrolling grid. Moves with the music (iChannel0).
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
    vec2 uv = (fragCoord - 0.5 * iResolution.xy) / iResolution.y;
    float bass = texture(iChannel0, vec2(0.05, 0.25)).x;
    vec3 sky = mix(vec3(0.05, 0.02, 0.15), vec3(0.9, 0.2, 0.6), smoothstep(-0.1, 0.5, uv.y));
    float d = length(uv - vec2(0.0, 0.18));
    float sun = smoothstep(0.32 + 0.04 * bass, 0.30 + 0.04 * bass, d);
    float bands = step(0.0, sin((uv.y - 0.18) * 60.0 - iTime * 2.0)) + step(0.25, uv.y);
    vec3 col = sky + sun * min(bands, 1.0) * vec3(1.0, 0.55, 0.2);
    if (uv.y < -0.05) {
        float z = 0.25 / (-uv.y + 0.001);
        vec2 g = vec2(uv.x * z, z + iTime * 1.5);
        vec2 l = abs(fract(g) - 0.5);
        float line = smoothstep(0.03, 0.0, min(l.x, l.y) / z * 2.0);
        col = mix(vec3(0.02, 0.0, 0.08), vec3(0.2, 0.6, 1.0) * (1.0 + bass), line);
    }
    fragColor = vec4(col, 1.0);
}
