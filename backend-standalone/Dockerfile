FROM node:20-alpine AS runner

WORKDIR /app

# Copy dependency definitions
COPY package*.json ./

# Install production dependencies only
RUN npm install --omit=dev --no-audit --no-fund

# Copy backend source files
COPY index.js ./
COPY src/ ./src/

ENV NODE_ENV=production
ENV PORT=20025

EXPOSE 20025

CMD ["node", "index.js"]
