FROM node:24-alpine

WORKDIR /app

# Install prisma CLI for migrations
RUN apk add --no-cache openssl

# Copy package files and install dependencies
COPY package*.json ./
RUN npm ci

# Copy source code
COPY . .

# Generate Prisma client and build
RUN npx prisma generate
RUN npm run build

# Expose port
EXPOSE 4000

# Start the server
CMD ["npm", "start"]
