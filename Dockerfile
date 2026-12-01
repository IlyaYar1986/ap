FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY index.html seed.json ./
COPY server ./server
EXPOSE 8080
CMD ["npm", "start"]
