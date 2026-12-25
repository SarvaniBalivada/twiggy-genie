import axios from "axios";

const COMMERCE_API_URL = process.env.COMMERCE_API_URL || "http://localhost:4000";

export const commerceClient = axios.create({
  baseURL: COMMERCE_API_URL,
  timeout: 30000,
});

export function setAuthToken(token: string | undefined) {
  if (token) {
    commerceClient.defaults.headers.common["Authorization"] = `Bearer ${token}`;
  } else {
    delete commerceClient.defaults.headers.common["Authorization"];
  }
}
