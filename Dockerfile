# Stage 1 — build the Expo web app
# Metro/Expo has intermittently segfaulted under Alpine during Docker builds.
# Use a Debian build stage while preserving the small Alpine runtime image.
FROM node:20-bullseye-slim AS frontend
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npx expo export --platform web

# Stage 2 — production server
FROM node:20-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY server/package*.json ./
RUN npm ci --omit=dev
COPY server/ .
COPY --from=frontend /app/dist ./public
EXPOSE 3001
CMD ["node", "index.js"]
