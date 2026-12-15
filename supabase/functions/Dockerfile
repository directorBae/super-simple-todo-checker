# The `integrations` function, self-hosted. Build context: supabase/functions
FROM denoland/deno:2.1.4
WORKDIR /app
# --chown: the build host's file modes may not let other users read (e.g. 640 under a setgid group folder).
COPY --chown=deno:deno _shared ./_shared
COPY --chown=deno:deno selfhost.ts ./
USER deno
RUN deno cache selfhost.ts
ENV PORT=8000
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s \
  CMD ["deno", "eval", "const r = await fetch('http://127.0.0.1:8000/health'); Deno.exit(r.ok ? 0 : 1)"]
CMD ["deno", "run", "--allow-net", "--allow-env", "--allow-read=/app", "selfhost.ts"]
