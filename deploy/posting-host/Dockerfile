# 25 Dec (Vercel Hobby free CPU): the second, free host for posting calls (Render Free web service) runs this image.
# GitHub Actions builds the app (VF_STANDALONE=1) and this file only packs the result; secrets are never in the image,
# they are set on the host itself. See deploy/posting-host/README.md.
FROM node:24-slim
# Links the image to the repository, so the workflow's own token may publish it (GHCR denied the push without it).
LABEL org.opencontainers.image.source="https://github.com/kkhunmingg-commits/viralflow-ai"
WORKDIR /app
ENV NODE_ENV=production PORT=10000 HOSTNAME=0.0.0.0 NEXT_TELEMETRY_DISABLED=1
COPY standalone ./
COPY .next/static ./.next/static
COPY public ./public
USER node
EXPOSE 10000
CMD ["node", "server.js"]
