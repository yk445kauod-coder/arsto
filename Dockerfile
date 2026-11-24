FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci --workspaces=false
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/dist ./dist
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
EXPOSE 8787
CMD ["node", "dist/cli/bin.js", "serve", "./agents.js", "--host", "0.0.0.0"]
