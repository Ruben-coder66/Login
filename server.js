require("dotenv").config();
const express = require("express");
const session = require("express-session");
const axios = require("axios");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;

// ─── Middleware ───────────────────────────────────────────────
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, "./public")));
app.use(session({
    secret: process.env.SESSION_SECRET || "dev-secret",
    resave: false,
    saveUninitialized: false,
    cookie: { secure: false, maxAge: 1000 * 60 * 60 * 8 },
}));

const CLIENT_ID = process.env.HUBSPOT_CLIENT_ID;
const CLIENT_SECRET = process.env.HUBSPOT_CLIENT_SECRET;
const REDIRECT_URI = process.env.HUBSPOT_REDIRECT_URI;
const SCOPES = [
    "crm.objects.deals.read",
    "crm.objects.deals.write",
    "oauth",
].join(" ");

function requireAuth(req, res, next) {
    if (!req.session.accessToken) return res.redirect("/");
    next();
}

app.get("/", (req, res) => {
    if (req.session.accessToken) return res.redirect("/dashboard");
    res.sendFile(path.join(__dirname, "./public/index.html"));
});

app.get("/auth/login", (req, res) => {
    const url =
        `https://app.hubspot.com/oauth/authorize` +
        `?client_id=${CLIENT_ID}` +
        `&redirect_uri=${encodeURIComponent(REDIRECT_URI)}` +
        `&scope=${encodeURIComponent(SCOPES)}`;
    res.redirect(url);
});

app.get("/auth/callback", async (req, res) => {
    const { code, error } = req.query;
    if (error || !code) return res.redirect("/?error=oauth_denied");

    try {
        const tokenRes = await axios.post(
            "https://api.hubapi.com/oauth/v1/token",
            new URLSearchParams({
                grant_type: "authorization_code",
                client_id: CLIENT_ID,
                client_secret: CLIENT_SECRET,
                redirect_uri: REDIRECT_URI,
                code,
            }),
            { headers: { "Content-Type": "application/x-www-form-urlencoded" } }
        );

        const { access_token, refresh_token } = tokenRes.data;

        const userRes = await axios.get(
            `https://api.hubapi.com/oauth/v1/access-tokens/${access_token}`
        );

        req.session.accessToken = access_token;
        req.session.refreshToken = refresh_token;
        req.session.user = {
            email: userRes.data.user,
            hubId: userRes.data.hub_id,
            hubDomain: userRes.data.hub_domain,
        };

        console.log(`Login: ${userRes.data.user} (Hub: ${userRes.data.hub_id})`);
        res.redirect("/dashboard");

    } catch (err) {
        console.error("Error OAuth:", err.response?.data || err.message);
        res.redirect("/?error=token_failed");
    }
});

app.get("/auth/logout", (req, res) => {
    req.session.destroy();
    res.redirect("/");
});

app.get("/dashboard", requireAuth, (req, res) => {
    res.sendFile(path.join(__dirname, "./public/dashboard.html"));
});

app.get("/api/me", requireAuth, (req, res) => {
    res.json({ user: req.session.user });
});

app.get("/api/deals", requireAuth, async (req, res) => {
    try {
        const r = await axios.get(
            "https://api.hubapi.com/crm/v3/objects/deals?limit=10&properties=dealname,amount,dealstage,closedate&sort=-createdate",
            { headers: { Authorization: `Bearer ${req.session.accessToken}` } }
        );
        res.json(r.data);
    } catch (err) {
        console.error("Error deals:", err.response?.data || err.message);
        res.status(500).json({ error: "No se pudieron obtener los negocios" });
    }
});

app.post("/api/deals", requireAuth, async (req, res) => {
    const { dealname, amount, dealstage, closedate } = req.body;
    if (!dealname) return res.status(400).json({ error: "El nombre es obligatorio" });

    try {
        const r = await axios.post(
            "https://api.hubapi.com/crm/v3/objects/deals",
            {
                properties: {
                    dealname,
                    dealstage: dealstage || "appointmentscheduled",
                    ...(amount && { amount }),
                    ...(closedate && { closedate }),
                },
            },
            { headers: { Authorization: `Bearer ${req.session.accessToken}`, "Content-Type": "application/json" } }
        );
        console.log(`Deal creado: "${dealname}" (ID: ${r.data.id})`);
        res.status(201).json(r.data);
    } catch (err) {
        console.error("Error crear deal:", err.response?.data || err.message);
        res.status(500).json({ error: "No se pudo crear el negocio", detail: err.response?.data?.message || err.message });
    }
});

app.listen(PORT, () => {
    console.log(`\nhttp://localhost:${PORT}`);
    console.log(`   CLIENT_ID:     ${CLIENT_ID ? "Ok" : "Error"}`);
    console.log(`   CLIENT_SECRET: ${CLIENT_SECRET ? "Ok" : "Error"}`);
    console.log(`   REDIRECT_URI:  ${REDIRECT_URI}`);
});