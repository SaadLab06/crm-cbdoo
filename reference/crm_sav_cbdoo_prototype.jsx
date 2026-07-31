import React, { useState, useMemo, useRef } from "react";

/* ============================================================
   CRM SAV CBDOO — Prototype cliquable (données fictives)
   Onglets : Clients / Téléphone / Retours / Renvois / Chronopost
   Les connexions réelles (base SQL, n8n, Tasker, Gmail, Sheets)
   sont simulées : chaque zone indique sa future source.
   ============================================================ */

const C = {
  ink: "#182420",
  soft: "#5C6B62",
  paper: "#F3F5F1",
  card: "#FFFFFF",
  line: "#E1E6DF",
  forest: "#1F5C3D",
  forestDark: "#164630",
  sage: "#E4EEE6",
  sageLine: "#C9DACD",
  amber: "#A8690F",
  amberBg: "#F7ECDA",
  red: "#B03A2E",
  redBg: "#F8E6E3",
  blue: "#2C5FA8",
  blueBg: "#E4ECF7",
};

const font = "'Avenir Next','Segoe UI',system-ui,-apple-system,sans-serif";
const mono = "ui-monospace,'SF Mono','Cascadia Code',Menlo,monospace";

/* ---------------- Données fictives ---------------- */

const CLIENTS = [
  {
    id: 1, nom: "Théo Marchal", tel: "06 42 18 77 03", email: "theo.marchal@gmail.com",
    ville: "Lyon", primo: true, depuis: "24/07/2026",
    aime: ["Résines uniquement", "Ketama Gold"], evite: ["White Widow (goût trop herbeux)"],
    note: "Débute le CBD pour le sommeil. Préfère être appelé après 18h.",
    commandes: [{ id: "CB-10412", date: "24/07/2026", produits: "Résine Ketama Gold 5g", total: "34,90 €", statut: "Expédiée" }],
  },
  {
    id: 2, nom: "Sonia Ferreira", tel: "07 61 92 30 44", email: "sonia.ferreira@outlook.fr",
    ville: "Nantes", primo: true, depuis: "26/07/2026",
    aime: ["Huiles (10%)"], evite: [],
    note: "Checkout abandonné le 26/07, SMS parti, pas de réponse. À appeler aujourd'hui.",
    commandes: [{ id: "CB-10437", date: "26/07/2026", produits: "Huile CBD 10% 10ml", total: "39,90 €", statut: "Panier non validé" }],
  },
  {
    id: 3, nom: "Karim Bensaïd", tel: "06 77 04 51 28", email: "k.bensaid@free.fr",
    ville: "Marseille", primo: true, depuis: "20/07/2026",
    aime: ["Fleurs Amnesia", "Infusions"], evite: ["Gélules"],
    note: "Première commande partie en retour transporteur. Sensible aux délais de livraison.",
    commandes: [
      { id: "CB-10391", date: "20/07/2026", produits: "Fleur Amnesia 10g + Infusion Douce Nuit", total: "62,80 €", statut: "Retour transporteur" },
      { id: "CB-10122", date: "02/06/2026", produits: "Fleur Amnesia 10g", total: "49,90 €", statut: "Livrée" },
    ],
  },
  {
    id: 4, nom: "Lucie Andrieux", tel: "06 15 83 66 90", email: "lucie.andrieux@gmail.com",
    ville: "Bordeaux", primo: true, depuis: "27/07/2026",
    aime: [], evite: [],
    note: "Nouvelle cliente à contacter (call + SMS de bienvenue déjà parti).",
    commandes: [{ id: "CB-10449", date: "27/07/2026", produits: "Fleur White Widow 5g", total: "27,90 €", statut: "Payée" }],
  },
  {
    id: 5, nom: "Marc Denis", tel: "07 28 40 19 55", email: "marc.denis@laposte.net",
    ville: "Lille", primo: true, depuis: "22/07/2026",
    aime: ["Résines", "Charas"], evite: ["Huiles (n'aime pas la texture)"],
    note: "Colis en attente au point relais depuis 4 jours — relance faite le 27/07.",
    commandes: [{ id: "CB-10402", date: "22/07/2026", produits: "Résine Charas 10g", total: "58,90 €", statut: "En attente relais" }],
  },
  {
    id: 6, nom: "Nadia Roux", tel: "06 90 12 74 38", email: "nadia.roux@icloud.com",
    ville: "Toulouse", primo: true, depuis: "25/07/2026",
    aime: ["Infusions"], evite: ["Fleurs (odeur)"],
    note: "A reçu un produit endommagé (pot d'infusion cassé). Renvoi en cours.",
    commandes: [{ id: "CB-10428", date: "25/07/2026", produits: "Infusion Chanvre & Verveine x2", total: "24,80 €", statut: "Livrée — SAV" }],
  },
];

const APPELS_INIT = [
  { id: 0, clientId: null, numero: "06 51 27 94 08", type: "manque", date: "Auj. 11:23", duree: null, note: "Numéro inconnu — aucune fiche. SMS auto envoyé, tâche rappel créée dans la file du jour." },
  { id: 1, clientId: 4, type: "sortant", date: "Auj. 10:12", duree: "4 min 32", note: "Call de bienvenue. Très contente, découvre le CBD, orientée détente." },
  { id: 2, clientId: 2, type: "manque", date: "Auj. 09:47", duree: null, note: "SMS auto d'appel manqué envoyé depuis le 07. Tâche rappel créée." },
  { id: 3, clientId: 3, type: "entrant", date: "Hier 16:20", duree: "6 min 05", note: "Inquiet pour son colis en retour transporteur. Renvoi promis, voir onglet Renvois." },
  { id: 4, clientId: 1, type: "sortant", date: "Hier 11:03", duree: "3 min 10", note: "Joint. Conseil résine pour le soir, satisfait." },
  { id: 5, clientId: 5, type: "sortant", date: "27/07 15:41", duree: "2 min 44", note: "Relance retrait point relais avant retour du colis." },
  { id: 6, clientId: 6, type: "entrant", date: "26/07 14:12", duree: "5 min 58", note: "Pot d'infusion cassé à la réception. Renvoi accepté, photo reçue par mail." },
];

const SMS_INIT = {
  2: [
    { from: "jay", text: "Salut, c'est Jay, ton conseiller CBD chez CBDOO. Ta commande n'est pas finalisée, besoin d'aide ? Je suis dispo au 07 83 34 82 95. Peace", time: "26/07 18:05", auto: true },
    { from: "client", text: "Bonjour, je me demandais si l'huile 10% convient pour commencer ?", time: "Auj. 09:30" },
  ],
  4: [
    { from: "jay", text: "Bonjour, je suis Jay, ton conseiller personnel CBDOO. Merci pour ta commande. Je reste à ta disposition si besoin. Numéro : 07 83 34 82 95", time: "27/07 09:15", auto: true },
    { from: "client", text: "Merci beaucoup ! J'attends le colis avec impatience", time: "27/07 09:52" },
  ],
  5: [
    { from: "jay", text: "Bonjour, ton colis t'attend au point relais Tabac de la Gare depuis 4 jours. Il repartira bientôt, pense a le retirer. Jay de CBDOO", time: "27/07 15:50" },
    { from: "client", text: "Oups merci du rappel, j'y passe demain", time: "27/07 16:02" },
  ],
  6: [
    { from: "client", text: "Bonjour, un des pots d'infusion est arrivé cassé, je vous envoie une photo par mail", time: "26/07 13:58" },
    { from: "jay", text: "Bonjour, désolé pour ça. On te renvoie un pot des demain, sans frais. Jay de CBDOO", time: "26/07 14:25" },
  ],
};

const RETOURS_INIT = [
  { id: 1, clientId: 3, commande: "CB-10391", transporteur: "Chronopost", tracking: "XT884201456FR", motif: "Adresse illisible — retour expéditeur", statut: "En transit retour", date: "23/07/2026" },
  { id: 2, clientId: 5, commande: "CB-10402", transporteur: "Mondial Relay", tracking: "MR-4471203988", motif: "Non retiré en point relais (J+10)", statut: "Retour programmé", date: "01/08/2026" },
  { id: 3, clientId: 6, commande: "CB-10428", transporteur: "Colissimo", tracking: "6A22014583317", motif: "Produit endommagé — retour partiel", statut: "Reçu à l'entrepôt", date: "27/07/2026" },
];

const RENVOIS_INIT = [
  { id: 1, clientId: 6, transporteur: "Colissimo", produits: "Infusion Chanvre & Verveine x1", cause: "Produit cassé à la livraison", date: "28/07/2026", statut: "À expédier" },
  { id: 2, clientId: 3, transporteur: "Chronopost", produits: "Fleur Amnesia 10g + Infusion Douce Nuit", cause: "Retour transporteur (adresse)", date: "26/07/2026", statut: "Expédié" },
];

const CHRONO_INIT = [
  { id: 1, tracking: "XT884201456FR", clientId: 3, commande: "CB-10391", dateCommande: "20/07/2026", motif: "Retour expéditeur — frais contestés", dateDemande: "24/07/2026", statut: "En attente" },
  { id: 2, tracking: "XT884201499FR", clientId: 1, commande: "CB-10412", dateCommande: "24/07/2026", motif: "Livraison J+4 (engagement J+1)", dateDemande: "26/07/2026", statut: "En attente" },
  { id: 3, tracking: "XT871442870FR", clientId: null, commande: "CB-10298", dateCommande: "28/06/2026", motif: "Colis perdu", dateDemande: "02/07/2026", statut: "Remboursé" },
];

const TACHES_INIT = [
  { id: 1, clientId: 4, commandeId: "CB-10449", type: "Appeler le nouveau client", detail: "Commande payée hier — call de bienvenue", prio: "haute", statut: "à faire" },
  { id: 2, clientId: 2, type: "Rappeler (appel manqué)", detail: "Appel manqué ce matin 09:47 — SMS auto déjà parti", prio: "haute", statut: "à faire" },
  { id: 6, clientId: null, numero: "06 51 27 94 08", type: "Rappeler (appel manqué — numéro inconnu)", detail: "Appel manqué à 11:23 — aucune fiche ne correspond à ce numéro. SMS auto parti quand même. Rattacher ou créer la fiche après le rappel.", prio: "haute", statut: "à faire" },
  { id: 3, clientId: 2, commandeId: "CB-10437", type: "Call checkout abandonné", detail: "Panier non validé depuis le 26/07, pas de réponse au SMS", prio: "moyenne", statut: "à faire" },
  { id: 4, clientId: 5, commandeId: "CB-10402", type: "Relance point relais", detail: "Colis en attente J+4 — vérifier retrait demain", prio: "moyenne", statut: "fait" },
  { id: 5, clientId: 6, commandeId: "CB-10428", type: "Suivre le renvoi", detail: "Pot d'infusion cassé — renvoi à expédier aujourd'hui", prio: "haute", statut: "à faire" },
];

const MAILS_INIT = [
  {
    id: 1, clientId: 6, objet: "Photo du pot cassé", date: "26/07 14:02", statut: "brouillon prêt",
    extrait: "Bonjour, voici la photo du pot d'infusion arrivé cassé. Que fait-on ?",
    brouillon: "Bonjour Nadia, merci pour la photo, c'est bien noté. On vous renvoie un pot dès demain par Colissimo, sans frais et sans retour à faire de votre côté. Bonne journée, Jay de CBDOO",
  },
  {
    id: 2, clientId: 1, objet: "Question dosage résine", date: "Auj. 08:41", statut: "brouillon prêt",
    extrait: "Bonjour, quelle quantité de résine me conseillez-vous pour une soirée détente ?",
    brouillon: "Bonjour Théo, pour une soirée détente, commencez doucement avec une petite quantité et ajustez selon votre ressenti. La Ketama Gold que vous avez choisie est parfaite pour ça. N'hésitez pas si besoin, Jay de CBDOO",
  },
  {
    id: 3, clientId: 3, objet: "Où en est mon renvoi ?", date: "Auj. 10:05", statut: "à traiter",
    extrait: "Bonjour, avez-vous pu renvoyer ma commande suite au retour transporteur ?",
    brouillon: null,
  },
];

const AVIS_INIT = [
  { id: 1, clientId: 1, source: "Avis Garantis", note: 5, date: "27/07/2026", texte: "Super accueil, Jay m'a appelé pour ma première commande, ça change tout. Résine top.", rattache: true },
  { id: 2, clientId: 3, source: "Google", note: 3, date: "25/07/2026", texte: "Bons produits mais souci de livraison sur ma dernière commande. J'attends le renvoi.", rattache: true },
  { id: 3, clientId: null, source: "Trustpilot", note: 4, date: "24/07/2026", texte: "Livraison rapide, site clair. Je recommande.", rattache: false },
];

const COMMANDES_INIT = [
  {
    id: "CB-10449", clientId: 4, date: "27/07/2026", statut: "Payée", paiement: "Carte bancaire",
    transporteur: "Colissimo", tracking: "6A22014583442", livraison: "Domicile",
    lignes: [{ produit: "Fleur White Widow 5g", qte: 1, prix: "27,90 €" }],
    sousTotal: "27,90 €", port: "Offert", total: "27,90 €",
  },
  {
    id: "CB-10437", clientId: 2, date: "26/07/2026", statut: "Panier non validé", paiement: "—",
    transporteur: "—", tracking: null, livraison: "—",
    lignes: [{ produit: "Huile CBD 10% 10ml", qte: 1, prix: "39,90 €" }],
    sousTotal: "39,90 €", port: "—", total: "39,90 €",
  },
  {
    id: "CB-10428", clientId: 6, date: "25/07/2026", statut: "Livrée — SAV", paiement: "PayPal",
    transporteur: "Colissimo", tracking: "6A22014583317", livraison: "Domicile",
    lignes: [{ produit: "Infusion Chanvre & Verveine", qte: 2, prix: "12,40 €" }],
    sousTotal: "24,80 €", port: "Offert", total: "24,80 €",
  },
  {
    id: "CB-10412", clientId: 1, date: "24/07/2026", statut: "Expédiée", paiement: "Carte bancaire",
    transporteur: "Chronopost", tracking: "XT884201499FR", livraison: "Domicile — express",
    lignes: [{ produit: "Résine Ketama Gold 5g", qte: 1, prix: "34,90 €" }],
    sousTotal: "34,90 €", port: "Offert", total: "34,90 €",
  },
  {
    id: "CB-10402", clientId: 5, date: "22/07/2026", statut: "En attente relais", paiement: "Apple Pay",
    transporteur: "Mondial Relay", tracking: "MR-4471203988", livraison: "Point relais — Tabac de la Gare, Lille",
    lignes: [{ produit: "Résine Charas 10g", qte: 1, prix: "58,90 €" }],
    sousTotal: "58,90 €", port: "Offert", total: "58,90 €",
  },
  {
    id: "CB-10391", clientId: 3, date: "20/07/2026", statut: "Retour transporteur", paiement: "Carte bancaire",
    transporteur: "Chronopost", tracking: "XT884201456FR", livraison: "Domicile",
    lignes: [
      { produit: "Fleur Amnesia 10g", qte: 1, prix: "49,90 €" },
      { produit: "Infusion Douce Nuit", qte: 1, prix: "12,90 €" },
    ],
    sousTotal: "62,80 €", port: "Offert", total: "62,80 €",
  },
];

/* ---------------- Petits composants ---------------- */

const Badge = ({ children, tone = "sage" }) => {
  const tones = {
    sage: { bg: C.sage, fg: C.forestDark, bd: C.sageLine },
    amber: { bg: C.amberBg, fg: C.amber, bd: "#E8D3AE" },
    red: { bg: C.redBg, fg: C.red, bd: "#EBC7C1" },
    blue: { bg: C.blueBg, fg: C.blue, bd: "#C6D6EE" },
    ink: { bg: "#EDEFEA", fg: C.soft, bd: C.line },
  }[tone];
  return (
    <span style={{
      background: tones.bg, color: tones.fg, border: `1px solid ${tones.bd}`,
      borderRadius: 999, padding: "2px 10px", fontSize: 12, fontWeight: 600, whiteSpace: "nowrap",
    }}>{children}</span>
  );
};

const SourceTag = ({ children }) => (
  <span style={{
    fontSize: 11, color: C.soft, border: `1px dashed ${C.sageLine}`, borderRadius: 6,
    padding: "3px 8px", background: "#FBFCFA",
  }}>⇄ {children}</span>
);

const SectionTitle = ({ title, right }) => (
  <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12, margin: "0 0 14px", flexWrap: "wrap" }}>
    <h2 style={{ margin: 0, fontSize: 19, fontWeight: 700, letterSpacing: "-0.01em", color: C.ink }}>{title}</h2>
    <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>{right}</div>
  </div>
);

const Card = ({ children, style }) => (
  <div style={{ background: C.card, border: `1px solid ${C.line}`, borderRadius: 12, ...style }}>{children}</div>
);

const Th = ({ children, w }) => (
  <th style={{
    textAlign: "left", fontSize: 11.5, textTransform: "uppercase", letterSpacing: "0.06em",
    color: C.soft, fontWeight: 700, padding: "10px 14px", borderBottom: `1px solid ${C.line}`, width: w,
  }}>{children}</th>
);
const Td = ({ children, style }) => (
  <td style={{ padding: "12px 14px", borderBottom: `1px solid ${C.line}`, fontSize: 13.5, color: C.ink, verticalAlign: "top", ...style }}>{children}</td>
);

const statutTone = (s) => {
  const t = s.toLowerCase();
  if (t.includes("rembours") || t.includes("livr") || t.includes("expédié") && !t.includes("à ex")) return "sage";
  if (t.includes("attente") || t.includes("programm") || t.includes("à ex") || t.includes("transit")) return "amber";
  if (t.includes("refus") || t.includes("perdu") || t.includes("manqu") || t.includes("non valid") || t.includes("retour trans")) return "red";
  return "ink";
};

/* ---------------- Onglet Clients ---------------- */

function OngletClients({ clients, appels, onOpenSms }) {
  const [selId, setSelId] = useState(null);
  const [q, setQ] = useState("");
  const sel = clients.find((c) => c.id === selId);
  const list = clients.filter((c) => (c.nom + c.tel + c.ville).toLowerCase().includes(q.toLowerCase()));

  if (sel) {
    const appelsClient = appels.filter((a) => a.clientId === sel.id);
    return (
      <div>
        <button onClick={() => setSelId(null)} style={btnGhost}>← Retour à la liste</button>
        <div style={{ display: "grid", gridTemplateColumns: "minmax(260px,1.1fr) minmax(280px,1.6fr)", gap: 16, marginTop: 14, alignItems: "start" }} className="fiche-grid">
          <Card style={{ padding: 18 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "start", gap: 8 }}>
              <div>
                <div style={{ fontSize: 21, fontWeight: 700, letterSpacing: "-0.01em" }}>{sel.nom}</div>
                <div style={{ color: C.soft, fontSize: 13, marginTop: 2 }}>{sel.ville} · client depuis le {sel.depuis}</div>
              </div>
              <Badge tone="blue">Nouveau client</Badge>
            </div>
            <div style={{ marginTop: 14, display: "grid", gap: 6, fontSize: 13.5 }}>
              <div>📞 <span style={{ fontFamily: mono }}>{sel.tel}</span></div>
              <div>✉️ {sel.email} <span style={{ marginLeft: 6 }}><SourceTag>Gmail</SourceTag></span></div>
            </div>

            <div style={{ marginTop: 18 }}>
              <div style={miniLabel}>Préférences produit</div>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 6 }}>
                {sel.aime.map((a) => <Badge key={a} tone="sage">👍 {a}</Badge>)}
                {sel.evite.map((a) => <Badge key={a} tone="red">👎 {a}</Badge>)}
                {sel.aime.length + sel.evite.length === 0 && <span style={{ color: C.soft, fontSize: 13 }}>Pas encore renseignées — à compléter après le 1er call.</span>}
              </div>
            </div>

            <div style={{ marginTop: 16 }}>
              <div style={miniLabel}>Note SAV</div>
              <p style={{ margin: "6px 0 0", fontSize: 13.5, lineHeight: 1.5, color: C.ink }}>{sel.note}</p>
            </div>

            <div style={{ marginTop: 18, display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button style={btnPrimary} onClick={() => alert("Prototype : lancerait l'appel depuis le téléphone SAV (07), journalisé via Tasker.")}>📞 Appeler</button>
              <button style={btnSecondary} onClick={() => onOpenSms(sel.id)}>💬 SMS</button>
              <button style={btnSecondary} onClick={() => alert("Prototype : ouvrirait un brouillon Gmail pré-rempli (relu par Jay avant envoi).")}>✉️ Mail</button>
            </div>
          </Card>

          <div style={{ display: "grid", gap: 16 }}>
            <Card style={{ padding: 18 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
                <div style={miniLabel}>Commandes</div>
                <SourceTag>Boutique CBDOO → n8n → base SQL</SourceTag>
              </div>
              <div style={{ marginTop: 8, display: "grid", gap: 8 }}>
                {sel.commandes.map((cmd) => (
                  <div key={cmd.id} style={{ border: `1px solid ${C.line}`, borderRadius: 10, padding: "10px 12px", display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
                    <div>
                      <span style={{ fontFamily: mono, fontSize: 12.5, color: C.soft }}>{cmd.id}</span>
                      <div style={{ fontSize: 13.5, marginTop: 2 }}>{cmd.produits}</div>
                    </div>
                    <div style={{ textAlign: "right" }}>
                      <div style={{ fontWeight: 700 }}>{cmd.total}</div>
                      <div style={{ marginTop: 4 }}><Badge tone={statutTone(cmd.statut)}>{cmd.statut}</Badge></div>
                    </div>
                  </div>
                ))}
              </div>
            </Card>

            <Card style={{ padding: 18 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
                <div style={miniLabel}>Derniers contacts</div>
                <SourceTag>Tasker + Gmail → timeline</SourceTag>
              </div>
              <div style={{ marginTop: 8 }}>
                {appelsClient.length === 0 && <div style={{ color: C.soft, fontSize: 13 }}>Aucun appel enregistré pour l'instant.</div>}
                {appelsClient.map((a) => (
                  <div key={a.id} style={{ padding: "10px 0", borderBottom: `1px solid ${C.line}` }}>
                    <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                      <Badge tone={a.type === "manque" ? "red" : "sage"}>
                        {a.type === "entrant" ? "↙ Appel entrant" : a.type === "sortant" ? "↗ Appel sortant" : "✕ Appel manqué"}
                      </Badge>
                      <span style={{ fontSize: 12.5, color: C.soft }}>{a.date}{a.duree ? ` · ${a.duree}` : ""}</span>
                    </div>
                    <p style={{ margin: "6px 0 0", fontSize: 13.5, lineHeight: 1.5 }}>{a.note}</p>
                  </div>
                ))}
              </div>
            </Card>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div>
      <SectionTitle
        title="Clients"
        right={<>
          <SourceTag>Base SQL — nouveaux clients uniquement</SourceTag>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Rechercher nom, tel, ville…" style={inputStyle} />
        </>}
      />
      <Card>
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead><tr><Th>Client</Th><Th>Téléphone</Th><Th>Ville</Th><Th>Préférences</Th><Th>Dernière commande</Th></tr></thead>
            <tbody>
              {list.map((c) => (
                <tr key={c.id} onClick={() => setSelId(c.id)} style={{ cursor: "pointer" }}
                  onMouseEnter={(e) => e.currentTarget.style.background = "#F7FAF6"}
                  onMouseLeave={(e) => e.currentTarget.style.background = "transparent"}>
                  <Td style={{ fontWeight: 700 }}>{c.nom}</Td>
                  <Td style={{ fontFamily: mono, fontSize: 12.5 }}>{c.tel}</Td>
                  <Td>{c.ville}</Td>
                  <Td>
                    <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                      {c.aime.slice(0, 1).map((a) => <Badge key={a} tone="sage">👍 {a}</Badge>)}
                      {c.evite.slice(0, 1).map((a) => <Badge key={a} tone="red">👎 {a.split(" (")[0]}</Badge>)}
                      {c.aime.length + c.evite.length === 0 && <span style={{ color: C.soft, fontSize: 12.5 }}>—</span>}
                    </div>
                  </Td>
                  <Td><Badge tone={statutTone(c.commandes[0].statut)}>{c.commandes[0].statut}</Badge></Td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

/* ---------------- Onglet Téléphone ---------------- */

function OngletTelephone({ clients, appels, sms, setSms, focusClientId, setFocusClientId }) {
  const [vue, setVue] = useState(focusClientId ? "sms" : "appels");
  const threadIds = Object.keys(sms).map(Number);
  const [threadId, setThreadId] = useState(focusClientId && threadIds.includes(focusClientId) ? focusClientId : threadIds[0]);
  const [draft, setDraft] = useState("");
  const nom = (id) => clients.find((c) => c.id === id)?.nom ?? "Inconnu";

  React.useEffect(() => {
    if (focusClientId) {
      setVue("sms");
      if (!sms[focusClientId]) setSms((s) => ({ ...s, [focusClientId]: [] }));
      setThreadId(focusClientId);
      setFocusClientId(null);
    }
  }, [focusClientId]); // eslint-disable-line

  const envoyer = () => {
    const txt = draft.trim();
    if (!txt) return;
    const seg = txt.length <= 160 ? 1 : Math.ceil(txt.length / 153);
    setSms((s) => ({ ...s, [threadId]: [...(s[threadId] || []), { from: "jay", text: txt, time: "Auj. " + new Date().toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" }), seg }] }));
    setDraft("");
  };

  return (
    <div>
      <SectionTitle
        title="Téléphone SAV — 07 83 34 82 95"
        right={<SourceTag>Synchronisé via Tasker + n8n (appels & SMS)</SourceTag>}
      />
      <div style={{ display: "flex", gap: 8, marginBottom: 14 }}>
        <button style={vue === "appels" ? pillOn : pillOff} onClick={() => setVue("appels")}>Historique d'appels</button>
        <button style={vue === "sms" ? pillOn : pillOff} onClick={() => setVue("sms")}>Conversations SMS</button>
      </div>

      {vue === "appels" && (
        <Card>
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead><tr><Th w="160">Quand</Th><Th w="150">Type</Th><Th>Client</Th><Th w="90">Durée</Th><Th>Résumé (note vocale → IA)</Th></tr></thead>
              <tbody>
                {appels.map((a) => (
                  <tr key={a.id}>
                    <Td style={{ color: C.soft, fontSize: 12.5 }}>{a.date}</Td>
                    <Td><Badge tone={a.type === "manque" ? "red" : "sage"}>{a.type === "entrant" ? "↙ Entrant" : a.type === "sortant" ? "↗ Sortant" : "✕ Manqué"}</Badge></Td>
                    <Td style={{ fontWeight: 700 }}>{a.clientId ? nom(a.clientId) : <span><Badge tone="amber">Inconnu</Badge> <span style={{ fontFamily: mono, fontSize: 12.5, fontWeight: 400 }}>{a.numero}</span></span>}</Td>
                    <Td style={{ fontFamily: mono, fontSize: 12.5 }}>{a.duree ?? "—"}</Td>
                    <Td style={{ color: C.ink, lineHeight: 1.5 }}>{a.note}</Td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {vue === "sms" && (
        <div style={{ display: "grid", gridTemplateColumns: "220px 1fr", gap: 14, alignItems: "start" }} className="sms-grid">
          <Card style={{ overflow: "hidden" }}>
            {Object.keys(sms).map(Number).map((id) => (
              <button key={id} onClick={() => setThreadId(id)} style={{
                display: "block", width: "100%", textAlign: "left", padding: "12px 14px", border: "none",
                borderBottom: `1px solid ${C.line}`, background: id === threadId ? C.sage : "transparent",
                cursor: "pointer", fontFamily: font,
              }}>
                <div style={{ fontWeight: 700, fontSize: 13.5, color: C.ink }}>{nom(id)}</div>
                <div style={{ fontSize: 12, color: C.soft, marginTop: 2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {(sms[id][sms[id].length - 1]?.text) ?? "Nouvelle conversation"}
                </div>
              </button>
            ))}
          </Card>

          <Card style={{ display: "flex", flexDirection: "column", minHeight: 420 }}>
            <div style={{ padding: "12px 16px", borderBottom: `1px solid ${C.line}`, display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 6 }}>
              <div style={{ fontWeight: 700 }}>{nom(threadId)}</div>
              <span style={{ fontSize: 12, color: C.soft }}>Envoi réel : n8n → Tasker → 07, journalisé dans la fiche</span>
            </div>
            <div style={{ flex: 1, padding: 16, display: "flex", flexDirection: "column", gap: 10, overflowY: "auto" }}>
              {(sms[threadId] || []).map((m, i) => (
                <div key={i} style={{ alignSelf: m.from === "jay" ? "flex-end" : "flex-start", maxWidth: "78%" }}>
                  <div style={{
                    background: m.from === "jay" ? C.forest : "#EDEFEA",
                    color: m.from === "jay" ? "#FFF" : C.ink,
                    borderRadius: m.from === "jay" ? "14px 14px 4px 14px" : "14px 14px 14px 4px",
                    padding: "9px 13px", fontSize: 13.5, lineHeight: 1.5,
                  }}>{m.text}</div>
                  <div style={{ fontSize: 11, color: C.soft, marginTop: 3, textAlign: m.from === "jay" ? "right" : "left" }}>
                    {m.time}{m.auto ? " · automatique" : ""}{m.seg > 1 ? ` · ⚠ ${m.seg} segments` : ""}
                  </div>
                </div>
              ))}
              {(sms[threadId] || []).length === 0 && <div style={{ color: C.soft, fontSize: 13 }}>Aucun SMS échangé. Écris le premier message ci-dessous.</div>}
            </div>
            <div style={{ padding: 12, borderTop: `1px solid ${C.line}` }}>
              <div style={{ display: "flex", gap: 8 }}>
                <input value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => e.key === "Enter" && envoyer()}
                  placeholder="Écrire un SMS (pas d'émoji, apostrophes droites)…" style={{ ...inputStyle, flex: 1, width: "auto" }} />
                <button style={btnPrimary} onClick={envoyer}>Envoyer</button>
              </div>
              <div style={{ fontSize: 11.5, color: draft.length > 160 ? C.amber : C.soft, marginTop: 6 }}>
                {draft.length} caractères — {draft.length <= 160 ? "1 segment ✓" : `${Math.ceil(draft.length / 153)} segments (dépasse 160)`}
              </div>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}

/* ---------------- Onglet Retours ---------------- */

function OngletRetours({ clients, retours, setRetours }) {
  const nom = (id) => clients.find((c) => c.id === id)?.nom ?? "—";
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ clientId: clients[0].id, transporteur: "Chronopost", commande: "", tracking: "", motif: "", statut: "En transit retour" });

  const ajouter = () => {
    if (!form.motif.trim()) return;
    setRetours((r) => [{ id: Date.now(), ...form, clientId: Number(form.clientId), date: new Date().toLocaleDateString("fr-FR") }, ...r]);
    setForm({ ...form, commande: "", tracking: "", motif: "" });
    setOpen(false);
  };

  return (
    <div>
      <SectionTitle
        title="Colis en retour"
        right={<>
          <SourceTag>Saisi par Jay · statuts suivis via API transporteurs</SourceTag>
          <button style={btnPrimary} onClick={() => setOpen(!open)}>{open ? "Annuler" : "+ Noter un retour"}</button>
        </>}
      />

      {open && (
        <Card style={{ padding: 16, marginBottom: 14 }}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(180px,1fr))", gap: 10 }}>
            <label style={lbl}>Client
              <select value={form.clientId} onChange={(e) => setForm({ ...form, clientId: e.target.value })} style={inputStyle}>
                {clients.map((c) => <option key={c.id} value={c.id}>{c.nom}</option>)}
              </select>
            </label>
            <label style={lbl}>Transporteur
              <select value={form.transporteur} onChange={(e) => setForm({ ...form, transporteur: e.target.value })} style={inputStyle}>
                {["Chronopost", "Colissimo", "Mondial Relay", "GLS"].map((t) => <option key={t}>{t}</option>)}
              </select>
            </label>
            <label style={lbl}>N° de commande
              <input value={form.commande} onChange={(e) => setForm({ ...form, commande: e.target.value })} placeholder="Ex : CB-10391" style={inputStyle} />
            </label>
            <label style={lbl}>N° de suivi
              <input value={form.tracking} onChange={(e) => setForm({ ...form, tracking: e.target.value })} placeholder="Ex : XT884201456FR" style={inputStyle} />
            </label>
            <label style={lbl}>Motif du retour
              <input value={form.motif} onChange={(e) => setForm({ ...form, motif: e.target.value })} placeholder="Ex : non retiré en point relais" style={inputStyle} />
            </label>
          </div>
          <button style={{ ...btnPrimary, marginTop: 12 }} onClick={ajouter}>Enregistrer le retour</button>
        </Card>
      )}

      <Card>
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead><tr><Th>Client</Th><Th>Commande</Th><Th>Transporteur</Th><Th>N° suivi</Th><Th>Motif</Th><Th>Statut</Th><Th>Retour prévu / reçu</Th></tr></thead>
            <tbody>
              {retours.map((r) => (
                <tr key={r.id}>
                  <Td style={{ fontWeight: 700 }}>{nom(r.clientId)}</Td>
                  <Td style={{ fontFamily: mono, fontSize: 12.5 }}>{r.commande}</Td>
                  <Td>{r.transporteur}</Td>
                  <Td style={{ fontFamily: mono, fontSize: 12.5 }}>{r.tracking}</Td>
                  <Td style={{ lineHeight: 1.5 }}>{r.motif}</Td>
                  <Td><Badge tone={statutTone(r.statut)}>{r.statut}</Badge></Td>
                  <Td style={{ color: C.soft }}>{r.date}</Td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      <p style={{ fontSize: 12.5, color: C.soft, marginTop: 10 }}>
        Jay note ici les colis en retour. Une fois le n° de suivi saisi, le statut se met à jour tout seul via l'API du transporteur.
      </p>
    </div>
  );
}

/* ---------------- Onglet Renvois ---------------- */

function OngletRenvois({ clients, renvois }) {
  const nom = (id) => clients.find((c) => c.id === id)?.nom ?? "—";

  return (
    <div>
      <SectionTitle
        title="Renvois aux clients"
        right={<SourceTag>Alimenté automatiquement depuis le Google Sheet « Renvois »</SourceTag>}
      />

      <Card>
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead><tr><Th>Client</Th><Th>Mode de transport</Th><Th>Produits renvoyés</Th><Th>Cause</Th><Th>Date</Th><Th>Statut</Th></tr></thead>
            <tbody>
              {renvois.map((r) => (
                <tr key={r.id}>
                  <Td style={{ fontWeight: 700 }}>{nom(r.clientId)}</Td>
                  <Td>{r.transporteur}</Td>
                  <Td style={{ lineHeight: 1.5 }}>{r.produits}</Td>
                  <Td style={{ lineHeight: 1.5 }}>{r.cause}</Td>
                  <Td style={{ color: C.soft }}>{r.date}</Td>
                  <Td><Badge tone={statutTone(r.statut)}>{r.statut}</Badge></Td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      <p style={{ fontSize: 12.5, color: C.soft, marginTop: 10 }}>
        Ce tableau se remplit tout seul : chaque ligne ajoutée dans le Google Sheet « Renvois » apparaît ici automatiquement, rattachée à la fiche client. Rien à saisir dans le CRM.
      </p>
    </div>
  );
}

/* ---------------- Onglet Chronopost ---------------- */

function OngletChronopost({ clients, demandes, setDemandes, commandes }) {
  const nom = (id) => (id ? clients.find((c) => c.id === id)?.nom : "—");
  const [analyse, setAnalyse] = useState(null); // null | "encours" | résultat
  const fileRef = useRef(null);
  const [open, setOpen] = useState(false);
  const cmdsChrono = commandes.filter((c) => c.transporteur === "Chronopost");
  const [form, setForm] = useState({ commandeId: cmdsChrono[0]?.id ?? "", motif: "" });

  const declarer = () => {
    const cmd = commandes.find((c) => c.id === form.commandeId);
    if (!cmd || !form.motif.trim()) return;
    setDemandes((ds) => [{
      id: Date.now(), tracking: cmd.tracking ?? "—", clientId: cmd.clientId,
      commande: cmd.id, dateCommande: cmd.date, motif: form.motif.trim(),
      dateDemande: new Date().toLocaleDateString("fr-FR"), statut: "En attente",
    }, ...ds]);
    setForm({ ...form, motif: "" });
    setOpen(false);
  };

  const lancerAnalyse = (fichier) => {
    setAnalyse("encours");
    setTimeout(() => {
      // Simulation : la facture rembourse XT884201456FR mais pas XT884201499FR
      const rembourses = ["XT884201456FR"];
      setDemandes((ds) => ds.map((d) => rembourses.includes(d.tracking) && d.statut === "En attente" ? { ...d, statut: "Remboursé" } : d));
      setAnalyse({
        fichier,
        lignes: [
          { tracking: "XT884201456FR", montant: "12,40 €", ok: true },
          { tracking: "XT902117745FR", montant: "6,20 €", ok: null },
        ],
        manquants: ["XT884201499FR"],
      });
    }, 900);
  };

  return (
    <div>
      <SectionTitle
        title="Chronopost — demandes de remboursement"
        right={<>
          <SourceTag>Déclaré par Jay · rapprochement facture auto</SourceTag>
          <button style={btnPrimary} onClick={() => setOpen(!open)}>{open ? "Annuler" : "+ Déclarer une demande"}</button>
        </>}
      />

      {open && (
        <Card style={{ padding: 16, marginBottom: 14 }}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(220px,1fr))", gap: 10 }}>
            <label style={lbl}>Commande concernée (Chronopost)
              <select value={form.commandeId} onChange={(e) => setForm({ ...form, commandeId: e.target.value })} style={inputStyle}>
                {cmdsChrono.map((c) => <option key={c.id} value={c.id}>{c.id} — {nom(c.clientId)} — {c.date}</option>)}
              </select>
            </label>
            <label style={lbl}>Motif de la demande
              <input value={form.motif} onChange={(e) => setForm({ ...form, motif: e.target.value })} placeholder="Ex : livraison en retard, colis perdu…" style={inputStyle} />
            </label>
          </div>
          <p style={{ fontSize: 12.5, color: C.soft, margin: "10px 0 0" }}>
            Le n° de suivi, le client, la date de commande et la date de demande (aujourd'hui) se remplissent tout seuls.
          </p>
          <button style={{ ...btnPrimary, marginTop: 12 }} onClick={declarer}>Enregistrer la demande</button>
        </Card>
      )}

      <div style={{ display: "grid", gridTemplateColumns: "1.7fr 1fr", gap: 16, alignItems: "start" }} className="chrono-grid">
        <Card>
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead><tr><Th>Commande</Th><Th>Client</Th><Th>N° suivi</Th><Th>Motif</Th><Th>Date commande</Th><Th>Demande faite le</Th><Th>Statut</Th></tr></thead>
              <tbody>
                {demandes.map((d) => (
                  <tr key={d.id}>
                    <Td style={{ fontFamily: mono, fontSize: 12.5, fontWeight: 700 }}>{d.commande}</Td>
                    <Td style={{ fontWeight: 700 }}>{nom(d.clientId)}</Td>
                    <Td style={{ fontFamily: mono, fontSize: 12.5 }}>{d.tracking}</Td>
                    <Td style={{ lineHeight: 1.5 }}>{d.motif}</Td>
                    <Td style={{ color: C.soft }}>{d.dateCommande}</Td>
                    <Td style={{ color: C.soft }}>{d.dateDemande}</Td>
                    <Td><Badge tone={statutTone(d.statut)}>{d.statut}</Badge></Td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>

        <Card style={{ padding: 18 }}>
          <div style={miniLabel}>Vérifier une facture Chronopost</div>
          <p style={{ fontSize: 13, color: C.soft, lineHeight: 1.55, margin: "8px 0 12px" }}>
            Dépose la facture mensuelle : le CRM compare les avoirs de la facture avec les demandes en attente et met les statuts à jour.
          </p>
          <input ref={fileRef} type="file" accept=".pdf,.csv,.xlsx" style={{ display: "none" }}
            onChange={(e) => e.target.files[0] && lancerAnalyse(e.target.files[0].name)} />
          <button style={{ ...btnPrimary, width: "100%" }} onClick={() => fileRef.current.click()}>⬆ Importer la facture</button>
          <button style={{ ...btnGhost, width: "100%", marginTop: 8 }} onClick={() => lancerAnalyse("facture_chronopost_juillet.pdf (démo)")}>
            Ou lancer la démo sans fichier
          </button>

          {analyse === "encours" && <p style={{ fontSize: 13, color: C.soft, marginTop: 12 }}>Analyse de la facture…</p>}

          {analyse && analyse !== "encours" && (
            <div style={{ marginTop: 14, borderTop: `1px solid ${C.line}`, paddingTop: 12 }}>
              <div style={{ fontSize: 12.5, color: C.soft, marginBottom: 8 }}>Résultat — {analyse.fichier}</div>
              {analyse.lignes.map((l) => (
                <div key={l.tracking} style={{ display: "flex", justifyContent: "space-between", gap: 8, fontSize: 13, padding: "6px 0" }}>
                  <span style={{ fontFamily: mono, fontSize: 12 }}>{l.tracking}</span>
                  <span>{l.montant} {l.ok === true ? <Badge tone="sage">Remboursé ✓</Badge> : <Badge tone="ink">Hors demandes</Badge>}</span>
                </div>
              ))}
              {analyse.manquants.map((t) => (
                <div key={t} style={{ display: "flex", justifyContent: "space-between", gap: 8, fontSize: 13, padding: "6px 0" }}>
                  <span style={{ fontFamily: mono, fontSize: 12 }}>{t}</span>
                  <Badge tone="amber">Absent de la facture — à relancer</Badge>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}

/* ---------------- Onglet File du jour ---------------- */

function OngletFileDuJour({ clients, taches, setTaches, commandes }) {
  const nom = (id) => clients.find((c) => c.id === id)?.nom ?? "—";
  const basculer = (id) => setTaches((ts) => ts.map((t) => t.id === id ? { ...t, statut: t.statut === "fait" ? "à faire" : "fait" } : t));
  const aFaire = taches.filter((t) => t.statut === "à faire");
  const faites = taches.filter((t) => t.statut === "fait");

  const Ligne = ({ t }) => {
    const tel = t.clientId ? clients.find((c) => c.id === t.clientId)?.tel : t.numero;
    const cmd = t.commandeId ? commandes.find((c) => c.id === t.commandeId) : null;
    return (
      <div style={{
        display: "flex", gap: 14, padding: "16px 18px", alignItems: "flex-start",
        background: C.card, border: `1px solid ${t.statut === "fait" ? C.line : C.sageLine}`,
        borderRadius: 14, boxShadow: t.statut === "fait" ? "none" : "0 1px 3px rgba(24,36,32,0.06)",
        opacity: t.statut === "fait" ? 0.55 : 1, transition: "opacity 0.2s",
      }}>
        <input type="checkbox" checked={t.statut === "fait"} onChange={() => basculer(t.id)} style={{ marginTop: 4, width: 17, height: 17, accentColor: C.forest, cursor: "pointer" }} />
        <div style={{ flex: 1 }}>
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <span style={{ fontWeight: 700, fontSize: 14.5, textDecoration: t.statut === "fait" ? "line-through" : "none" }}>{t.type}</span>
            {t.clientId
              ? <span style={{ fontSize: 13, color: C.forestDark, fontWeight: 600 }}>· {nom(t.clientId)}</span>
              : <Badge tone="amber">Inconnu</Badge>}
            {t.prio === "haute" && t.statut !== "fait" && <Badge tone="red">Prioritaire</Badge>}
          </div>
          <div style={{ fontFamily: mono, fontSize: 19, fontWeight: 700, letterSpacing: "0.02em", color: C.ink, marginTop: 8 }}>
            📞 {tel}
          </div>
          <div style={{ fontSize: 13, color: C.soft, marginTop: 6, lineHeight: 1.55 }}>{t.detail}</div>
          {cmd && (
            <div style={{ marginTop: 10, background: "#F7F9F5", borderRadius: 12, padding: "12px 14px" }}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                <span style={{ fontFamily: mono, fontSize: 12, color: C.soft }}>{cmd.id} · {cmd.date}</span>
                <Badge tone={statutTone(cmd.statut)}>{cmd.statut}</Badge>
              </div>
              {cmd.lignes.map((l, i) => (
                <div key={i} style={{ display: "flex", justifyContent: "space-between", gap: 8, fontSize: 13, marginTop: 6 }}>
                  <span>{l.produit} <span style={{ color: C.soft }}>× {l.qte}</span></span>
                  <span style={{ fontWeight: 600 }}>{l.prix}</span>
                </div>
              ))}
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, fontWeight: 800, marginTop: 8, paddingTop: 8, borderTop: `1px solid ${C.line}` }}>
                <span>Total</span><span>{cmd.total}</span>
              </div>
            </div>
          )}
          {!t.clientId && t.statut !== "fait" && (
            <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
              <button style={{ ...btnSecondary, padding: "5px 12px", fontSize: 12.5 }}
                onClick={() => alert("Prototype : créerait une fiche client avec ce numéro, à compléter après le rappel.")}>+ Créer une fiche</button>
              <button style={{ ...btnGhost, padding: "5px 12px", fontSize: 12.5 }}
                onClick={() => alert("Prototype : ouvrirait la recherche pour rattacher ce numéro à une fiche existante (client qui appelle d'un autre téléphone).")}>Rattacher à un client</button>
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <div>
      <SectionTitle
        title={`File du jour — ${aFaire.length} tâche${aFaire.length > 1 ? "s" : ""} à traiter`}
        right={<SourceTag>Générée auto : nouvelles commandes, appels manqués, relances</SourceTag>}
      />
      <div style={{ display: "grid", gap: 12 }}>
        {aFaire.map((t) => <Ligne key={t.id} t={t} />)}
        {faites.length > 0 && (
          <div style={{ ...miniLabel, marginTop: 6 }}>Fait aujourd'hui</div>
        )}
        {faites.map((t) => <Ligne key={t.id} t={t} />)}
        {taches.length === 0 && <div style={{ padding: 20, color: C.soft, fontSize: 13.5 }}>Rien à traiter. Belle journée.</div>}
      </div>
    </div>
  );
}

/* ---------------- Onglet Mails ---------------- */

function OngletMails({ clients, mails, setMails }) {
  const nom = (id) => clients.find((c) => c.id === id)?.nom ?? "—";
  const [selId, setSelId] = useState(mails[0]?.id ?? null);
  const sel = mails.find((m) => m.id === selId);
  const [texte, setTexte] = useState(sel?.brouillon ?? "");

  const choisir = (m) => { setSelId(m.id); setTexte(m.brouillon ?? ""); };
  const envoyer = () => {
    setMails((ms) => ms.map((m) => m.id === selId ? { ...m, statut: "répondu" } : m));
    alert("Prototype : le mail partirait via Gmail après ta relecture. Jamais d'envoi automatique d'une réponse (règle 4 du cahier des charges).");
  };

  return (
    <div>
      <SectionTitle title="Mails" right={<SourceTag>Gmail → brouillon IA (règles SAV) → relecture Jay</SourceTag>} />
      <div style={{ display: "grid", gridTemplateColumns: "300px 1fr", gap: 14, alignItems: "start" }} className="sms-grid">
        <Card style={{ overflow: "hidden" }}>
          {mails.map((m) => (
            <button key={m.id} onClick={() => choisir(m)} style={{
              display: "block", width: "100%", textAlign: "left", padding: "12px 14px", border: "none",
              borderBottom: `1px solid ${C.line}`, background: m.id === selId ? C.sage : "transparent",
              cursor: "pointer", fontFamily: font,
            }}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                <span style={{ fontWeight: 700, fontSize: 13.5, color: C.ink }}>{nom(m.clientId)}</span>
                <span style={{ fontSize: 11.5, color: C.soft }}>{m.date}</span>
              </div>
              <div style={{ fontSize: 13, color: C.ink, marginTop: 2 }}>{m.objet}</div>
              <div style={{ marginTop: 5 }}>
                <Badge tone={m.statut === "répondu" ? "sage" : m.statut === "brouillon prêt" ? "blue" : "amber"}>{m.statut}</Badge>
              </div>
            </button>
          ))}
        </Card>

        {sel && (
          <Card style={{ padding: 18 }}>
            <div style={{ fontWeight: 700, fontSize: 15 }}>{sel.objet}</div>
            <div style={{ fontSize: 12.5, color: C.soft, marginTop: 2 }}>{nom(sel.clientId)} · {sel.date}</div>
            <div style={{ marginTop: 12, background: "#F7F8F5", border: `1px solid ${C.line}`, borderRadius: 10, padding: "12px 14px", fontSize: 13.5, lineHeight: 1.55 }}>
              {sel.extrait}
            </div>
            <div style={{ marginTop: 16 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", flexWrap: "wrap", gap: 6 }}>
                <div style={miniLabel}>Réponse {sel.brouillon ? "(brouillon proposé par l'IA)" : ""}</div>
                <span style={{ fontSize: 11.5, color: C.soft }}>Toujours relu et envoyé par Jay — jamais automatique</span>
              </div>
              <textarea value={texte} onChange={(e) => setTexte(e.target.value)} rows={5}
                placeholder="Écris ta réponse (ou demande un brouillon IA)…"
                style={{ ...inputStyle, marginTop: 8, resize: "vertical", lineHeight: 1.55 }} />
              <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
                <button style={btnPrimary} onClick={envoyer}>Relire et envoyer</button>
                {!sel.brouillon && <button style={btnSecondary} onClick={() => setTexte("Bonjour Karim, oui, votre renvoi est parti hier par Chronopost, vous recevrez le suivi par SMS. Désolé pour ce contretemps. Jay de CBDOO")}>✨ Proposer un brouillon IA</button>}
              </div>
            </div>
          </Card>
        )}
      </div>
    </div>
  );
}

/* ---------------- Onglet Avis ---------------- */

function OngletAvis({ clients, avis }) {
  const nom = (id) => (id ? clients.find((c) => c.id === id)?.nom : null);
  const etoiles = (n) => "★".repeat(n) + "☆".repeat(5 - n);
  return (
    <div>
      <SectionTitle title="Avis clients" right={<SourceTag>Vérification auto des nouveaux avis → rattachement fiche</SourceTag>} />
      <div style={{ display: "grid", gap: 12 }}>
        {avis.map((a) => (
          <Card key={a.id} style={{ padding: 16 }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
              <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
                <span style={{ color: a.note >= 4 ? C.forest : a.note === 3 ? C.amber : C.red, fontSize: 15, letterSpacing: 2 }}>{etoiles(a.note)}</span>
                <Badge tone="ink">{a.source}</Badge>
                <span style={{ fontSize: 12.5, color: C.soft }}>{a.date}</span>
              </div>
              {a.rattache
                ? <Badge tone="sage">Rattaché à {nom(a.clientId)}</Badge>
                : <Badge tone="amber">Client non identifié — à rattacher</Badge>}
            </div>
            <p style={{ margin: "10px 0 0", fontSize: 13.5, lineHeight: 1.55 }}>{a.texte}</p>
          </Card>
        ))}
      </div>
    </div>
  );
}

/* ---------------- Onglet Règles SAV ---------------- */

function OngletRegles() {
  const [regles, setRegles] = useState([
    "Discours 100 % bien-être : le CBD apaise et détend. Aucune allégation santé.",
    "Produit cassé ou abîmé à la livraison : renvoi immédiat sans frais, photo demandée par mail.",
    "Colis en attente en point relais depuis 3 jours : SMS de relance, puis appel avant le retour.",
    "Toute réponse à un message entrant (mail, SMS, chat) : brouillon IA relu et envoyé par Jay, jamais d'envoi automatique.",
    "SMS : pas d'émoji, apostrophes droites, 1 segment (160 caractères max).",
  ]);
  const [nv, setNv] = useState("");
  return (
    <div>
      <SectionTitle title="Règles SAV" right={<SourceTag>Stockées dans le CRM, utilisées par l'IA pour les brouillons</SourceTag>} />
      <Card style={{ padding: 18 }}>
        <ol style={{ margin: 0, paddingLeft: 22, display: "grid", gap: 10 }}>
          {regles.map((r, i) => (
            <li key={i} style={{ fontSize: 13.5, lineHeight: 1.55 }}>
              {r}
              <button onClick={() => setRegles((rs) => rs.filter((_, j) => j !== i))}
                style={{ ...btnGhost, padding: "2px 8px", fontSize: 11.5, marginLeft: 8 }}>Retirer</button>
            </li>
          ))}
        </ol>
        <div style={{ display: "flex", gap: 8, marginTop: 16 }}>
          <input value={nv} onChange={(e) => setNv(e.target.value)} placeholder="Ajouter une règle…" style={{ ...inputStyle, flex: 1, width: "auto" }}
            onKeyDown={(e) => { if (e.key === "Enter" && nv.trim()) { setRegles((rs) => [...rs, nv.trim()]); setNv(""); } }} />
          <button style={btnPrimary} onClick={() => { if (nv.trim()) { setRegles((rs) => [...rs, nv.trim()]); setNv(""); } }}>Ajouter</button>
        </div>
      </Card>
    </div>
  );
}

/* ---------------- Onglet Commandes ---------------- */

function OngletCommandes({ clients, commandes }) {
  const nom = (id) => clients.find((c) => c.id === id)?.nom ?? "—";
  const [selId, setSelId] = useState(null);
  const sel = commandes.find((c) => c.id === selId);

  if (sel) {
    return (
      <div>
        <button onClick={() => setSelId(null)} style={btnGhost}>← Retour aux commandes</button>
        <div style={{ display: "grid", gridTemplateColumns: "1.6fr 1fr", gap: 16, marginTop: 14, alignItems: "start" }} className="chrono-grid">
          <Card style={{ padding: 18 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "start", flexWrap: "wrap", gap: 8 }}>
              <div>
                <div style={{ fontFamily: mono, fontSize: 13, color: C.soft }}>{sel.id}</div>
                <div style={{ fontSize: 20, fontWeight: 700, marginTop: 2 }}>{nom(sel.clientId)}</div>
                <div style={{ fontSize: 13, color: C.soft, marginTop: 2 }}>Commandée le {sel.date}</div>
              </div>
              <Badge tone={statutTone(sel.statut)}>{sel.statut}</Badge>
            </div>

            <div style={{ marginTop: 18 }}>
              <div style={miniLabel}>Produits</div>
              <div style={{ marginTop: 8 }}>
                {sel.lignes.map((l, i) => (
                  <div key={i} style={{ display: "flex", justifyContent: "space-between", gap: 10, padding: "9px 0", borderBottom: `1px solid ${C.line}`, fontSize: 13.5 }}>
                    <span>{l.produit} <span style={{ color: C.soft }}>× {l.qte}</span></span>
                    <span style={{ fontWeight: 600 }}>{l.prix}</span>
                  </div>
                ))}
                <div style={{ display: "flex", justifyContent: "space-between", padding: "9px 0", fontSize: 13, color: C.soft }}>
                  <span>Livraison</span><span>{sel.port}</span>
                </div>
                <div style={{ display: "flex", justifyContent: "space-between", padding: "9px 0", fontSize: 15, fontWeight: 800 }}>
                  <span>Total</span><span>{sel.total}</span>
                </div>
              </div>
            </div>
          </Card>

          <Card style={{ padding: 18 }}>
            <div style={miniLabel}>Paiement</div>
            <div style={{ fontSize: 14, marginTop: 6, fontWeight: 600 }}>{sel.paiement}</div>

            <div style={{ ...miniLabel, marginTop: 16 }}>Livraison</div>
            <div style={{ fontSize: 13.5, marginTop: 6, lineHeight: 1.5 }}>
              <div style={{ fontWeight: 600 }}>{sel.transporteur}</div>
              <div style={{ color: C.soft }}>{sel.livraison}</div>
              {sel.tracking && <div style={{ fontFamily: mono, fontSize: 12.5, marginTop: 4 }}>{sel.tracking}</div>}
            </div>

            {sel.tracking && (
              <button style={{ ...btnSecondary, width: "100%", marginTop: 14 }}
                onClick={() => alert("Prototype : afficherait le suivi du transporteur récupéré par API, sans quitter le CRM.")}>
                Voir le suivi du colis
              </button>
            )}
            <button style={{ ...btnGhost, width: "100%", marginTop: 8 }}
              onClick={() => alert("Prototype : ouvrirait la fiche client " + nom(sel.clientId) + ".")}>
              Ouvrir la fiche client
            </button>
          </Card>
        </div>
      </div>
    );
  }

  return (
    <div>
      <SectionTitle title="Dernières commandes" right={<SourceTag>Boutique CBDOO → n8n → base SQL (temps réel)</SourceTag>} />
      <Card>
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead><tr><Th>N°</Th><Th>Date</Th><Th>Client</Th><Th>Produits</Th><Th>Total</Th><Th>Paiement</Th><Th>Transporteur</Th><Th>Statut</Th></tr></thead>
            <tbody>
              {commandes.map((c) => (
                <tr key={c.id} onClick={() => setSelId(c.id)} style={{ cursor: "pointer" }}
                  onMouseEnter={(e) => e.currentTarget.style.background = "#F7FAF6"}
                  onMouseLeave={(e) => e.currentTarget.style.background = "transparent"}>
                  <Td style={{ fontFamily: mono, fontSize: 12.5 }}>{c.id}</Td>
                  <Td style={{ color: C.soft }}>{c.date}</Td>
                  <Td style={{ fontWeight: 700 }}>{nom(c.clientId)}</Td>
                  <Td style={{ lineHeight: 1.5 }}>{c.lignes.map((l) => `${l.produit} ×${l.qte}`).join(", ")}</Td>
                  <Td style={{ fontWeight: 700 }}>{c.total}</Td>
                  <Td>{c.paiement}</Td>
                  <Td>{c.transporteur}</Td>
                  <Td><Badge tone={statutTone(c.statut)}>{c.statut}</Badge></Td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

/* ---------------- Styles partagés ---------------- */

const miniLabel = { fontSize: 11.5, textTransform: "uppercase", letterSpacing: "0.07em", color: C.soft, fontWeight: 700 };
const inputStyle = {
  border: `1px solid ${C.line}`, borderRadius: 8, padding: "8px 12px", fontSize: 13.5,
  fontFamily: font, background: "#FFF", color: C.ink, outline: "none", width: "100%", boxSizing: "border-box",
};
const lbl = { display: "grid", gap: 4, fontSize: 12.5, fontWeight: 600, color: C.soft };
const btnPrimary = {
  background: C.forest, color: "#FFF", border: "none", borderRadius: 8, padding: "9px 16px",
  fontSize: 13.5, fontWeight: 700, cursor: "pointer", fontFamily: font,
};
const btnSecondary = { ...btnPrimary, background: C.sage, color: C.forestDark, border: `1px solid ${C.sageLine}` };
const btnGhost = { ...btnPrimary, background: "transparent", color: C.forestDark, border: `1px solid ${C.line}` };
const pillOn = { ...btnPrimary, borderRadius: 999, padding: "7px 16px" };
const pillOff = { ...btnGhost, borderRadius: 999, padding: "7px 16px", color: C.soft };

/* ---------------- App ---------------- */

export default function App() {
  const [tab, setTab] = useState("file");
  const [sms, setSms] = useState(SMS_INIT);
  const [renvois] = useState(RENVOIS_INIT);
  const [retours, setRetours] = useState(RETOURS_INIT);
  const [demandes, setDemandes] = useState(CHRONO_INIT);
  const [taches, setTaches] = useState(TACHES_INIT);
  const [mails, setMails] = useState(MAILS_INIT);
  const [focusClientId, setFocusClientId] = useState(null);

  const tabs = [
    { id: "file", label: "File du jour" },
    { id: "clients", label: "Clients" },
    { id: "commandes", label: "Commandes" },
    { id: "tel", label: "Téléphone" },
    { id: "mails", label: "Mails" },
    { id: "retours", label: "Retours" },
    { id: "renvois", label: "Renvois" },
    { id: "chrono", label: "Chronopost" },
    { id: "avis", label: "Avis" },
    { id: "regles", label: "Règles SAV" },
  ];

  const ouvrirSms = (clientId) => { setFocusClientId(clientId); setTab("tel"); };

  return (
    <div style={{ minHeight: "100vh", background: C.paper, fontFamily: font, color: C.ink }}>
      <style>{`
        @media (max-width: 760px) {
          .fiche-grid, .sms-grid, .chrono-grid { grid-template-columns: 1fr !important; }
        }
        button:focus-visible, input:focus-visible, select:focus-visible { outline: 2px solid ${C.forest}; outline-offset: 2px; }
        input::placeholder { color: #9AA79E; }
      `}</style>

      <header style={{ background: C.forestDark, color: "#FFF", padding: "14px 22px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
        <div style={{ display: "flex", alignItems: "baseline", gap: 10 }}>
          <span style={{ fontSize: 19, fontWeight: 800, letterSpacing: "-0.02em" }}>CBDOO</span>
          <span style={{ fontSize: 13, opacity: 0.75, fontWeight: 600, letterSpacing: "0.08em", textTransform: "uppercase" }}>CRM SAV · prototype</span>
        </div>
        <div style={{ fontSize: 12.5, opacity: 0.8 }}>Connecté : Jay · téléphone SAV 07 83 34 82 95</div>
      </header>

      <nav style={{ background: C.card, borderBottom: `1px solid ${C.line}`, padding: "0 14px", display: "flex", gap: 2, overflowX: "auto" }}>
        {tabs.map((t) => (
          <button key={t.id} onClick={() => setTab(t.id)} style={{
            border: "none", background: "transparent", fontFamily: font, cursor: "pointer",
            padding: "13px 14px", fontSize: 14, fontWeight: tab === t.id ? 800 : 600,
            color: tab === t.id ? C.forestDark : C.soft,
            borderBottom: `3px solid ${tab === t.id ? C.forest : "transparent"}`,
            whiteSpace: "nowrap",
          }}>{t.label}</button>
        ))}
      </nav>

      <main style={{ maxWidth: 1120, margin: "0 auto", padding: "22px 16px 60px" }}>
        {tab === "file" && <OngletFileDuJour clients={CLIENTS} taches={taches} setTaches={setTaches} commandes={COMMANDES_INIT} />}
        {tab === "clients" && <OngletClients clients={CLIENTS} appels={APPELS_INIT} onOpenSms={ouvrirSms} />}
        {tab === "commandes" && <OngletCommandes clients={CLIENTS} commandes={COMMANDES_INIT} />}
        {tab === "mails" && <OngletMails clients={CLIENTS} mails={mails} setMails={setMails} />}
        {tab === "avis" && <OngletAvis clients={CLIENTS} avis={AVIS_INIT} />}
        {tab === "regles" && <OngletRegles />}
        {tab === "tel" && <OngletTelephone clients={CLIENTS} appels={APPELS_INIT} sms={sms} setSms={setSms} focusClientId={focusClientId} setFocusClientId={setFocusClientId} />}
        {tab === "retours" && <OngletRetours clients={CLIENTS} retours={retours} setRetours={setRetours} />}
        {tab === "renvois" && <OngletRenvois clients={CLIENTS} renvois={renvois} />}
        {tab === "chrono" && <OngletChronopost clients={CLIENTS} demandes={demandes} setDemandes={setDemandes} commandes={COMMANDES_INIT} />}
      </main>
    </div>
  );
}
