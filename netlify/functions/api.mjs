// Netlify Function entry: wires real storage (Netlify Blobs) and Gmail SMTP into the core logic.
// All secrets come from Netlify environment variables, never from code.
import { getStore } from "@netlify/blobs";
import nodemailer from "nodemailer";
import { makeApp } from "./lib/core.mjs";

function blobStore() {
  const s = getStore({ name: "tic-ai", consistency: "strong" });
  return {
    get: (k) => s.get(k, { type: "json" }),
    set: (k, v) => s.setJSON(k, v),
    delete: (k) => s.delete(k),
    list: async (prefix) => (await s.list({ prefix })).blobs.map((b) => b.key),
  };
}

function gmailMailer(env) {
  if (!env.GMAIL_USER || !env.GMAIL_APP_PASSWORD) return null;
  const t = nodemailer.createTransport({
    host: "smtp.gmail.com",
    port: 465,
    secure: true,
    auth: { user: env.GMAIL_USER, pass: env.GMAIL_APP_PASSWORD },
  });
  return { send: ({ to, subject, text }) => t.sendMail({ from: `"AI Business Team" <${env.GMAIL_USER}>`, to, subject, text }) };
}

export default async (req) => {
  const env = process.env;
  return makeApp({ store: blobStore(), mail: gmailMailer(env), env })(req);
};

export const config = { path: "/api/*" };
