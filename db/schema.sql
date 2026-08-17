--
-- PostgreSQL database dump
--

\restrict Qu4gTaVUCGMJ021ItMPfnmk120gvV12V7BaclZDditkJNlfAKTnXkCYc5W056Hg

-- Dumped from database version 16.14 (Debian 16.14-1.pgdg13+1)
-- Dumped by pg_dump version 16.14 (Debian 16.14-1.pgdg13+1)

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: identifier_appelant(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.identifier_appelant(p_numero text) RETURNS TABLE(libelle text, client_id integer, nb_fiches bigint)
    LANGUAGE sql STABLE
    AS $$
    WITH f AS (
        SELECT id, nom FROM clients WHERE telephone = p_numero ORDER BY id
    )
    SELECT
        CASE
            WHEN (SELECT count(*) FROM f) = 0 THEN 'Numero inconnu'
            WHEN (SELECT count(*) FROM f) = 1 THEN (SELECT nom FROM f)
            ELSE (SELECT nom FROM f LIMIT 1) || ' (+' || ((SELECT count(*) FROM f) - 1) || ' fiche(s))'
        END,
        (SELECT id FROM f LIMIT 1),
        (SELECT count(*) FROM f)
$$;


--
-- Name: prochain_sms_a_envoyer(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.prochain_sms_a_envoyer() RETURNS TABLE(id bigint, charge_utile text)
    LANGUAGE plpgsql
    AS $$
BEGIN
    -- Pas de SMS entre 21h et 8h, heure de Paris.
    IF EXTRACT(HOUR FROM now() AT TIME ZONE 'Europe/Paris') NOT BETWEEN 8 AND 20 THEN
        RETURN;
    END IF;
    RETURN QUERY
    WITH suivant AS (
        SELECT s.id FROM sms_sortants s
        WHERE s.envoye_le IS NULL
          AND s.tentatives < 3
          AND (s.pris_le IS NULL OR s.pris_le < now() - interval '5 minutes')
        ORDER BY s.cree_le
        LIMIT 1
        FOR UPDATE SKIP LOCKED
    )
    UPDATE sms_sortants s
       SET pris_le = now(), tentatives = s.tentatives + 1
     WHERE s.id IN (SELECT suivant.id FROM suivant)
    RETURNING s.id, s.numero || '|' || s.texte;
END $$;


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: clients; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.clients (
    id integer NOT NULL,
    nom text NOT NULL,
    email text,
    telephone text,
    ville text,
    woo_customer_id integer,
    cree_le timestamp with time zone DEFAULT now() NOT NULL,
    maj_le timestamp with time zone DEFAULT now() NOT NULL,
    note_sav text,
    aime text[] DEFAULT '{}'::text[],
    evite text[] DEFAULT '{}'::text[],
    telephone_brut text,
    telephone_type text,
    telephone_motif text
);


--
-- Name: clients_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.clients_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: clients_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.clients_id_seq OWNED BY public.clients.id;


--
-- Name: commandes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.commandes (
    id text NOT NULL,
    numero_affiche text,
    client_id integer,
    date_commande timestamp with time zone NOT NULL,
    date_paiement timestamp with time zone,
    statut text NOT NULL,
    primo boolean DEFAULT false NOT NULL,
    paiement text,
    transporteur text,
    tracking text,
    mode_livraison text,
    total_cts integer,
    port_cts integer DEFAULT 0,
    source text DEFAULT 'woocommerce'::text NOT NULL,
    cree_le timestamp with time zone DEFAULT now() NOT NULL,
    maj_le timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: demandes_chronopost; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.demandes_chronopost (
    id integer NOT NULL,
    commande_id text,
    tracking text,
    motif text NOT NULL,
    date_demande date DEFAULT CURRENT_DATE NOT NULL,
    statut text DEFAULT 'En attente'::text NOT NULL,
    CONSTRAINT demandes_chronopost_statut_check CHECK ((statut = ANY (ARRAY['En attente'::text, 'Remboursé'::text, 'Refusé'::text, 'À relancer'::text])))
);


--
-- Name: demandes_chronopost_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.demandes_chronopost_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: demandes_chronopost_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.demandes_chronopost_id_seq OWNED BY public.demandes_chronopost.id;


--
-- Name: evenements_tasker; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.evenements_tasker (
    id bigint NOT NULL,
    evenement text NOT NULL,
    numero text,
    numero_brut text,
    numero_motif text,
    texte text,
    recu_le timestamp with time zone DEFAULT now() NOT NULL,
    payload_brut jsonb,
    CONSTRAINT evenements_tasker_evenement_check CHECK ((evenement = ANY (ARRAY['sonnerie'::text, 'decroche'::text, 'inactif'::text, 'sms_recu'::text, 'sms_envoye'::text])))
);


--
-- Name: evenements_tasker_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.evenements_tasker_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: evenements_tasker_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.evenements_tasker_id_seq OWNED BY public.evenements_tasker.id;


--
-- Name: evenements_woo; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.evenements_woo (
    id bigint NOT NULL,
    commande_woo text,
    topic text,
    recu_le timestamp with time zone DEFAULT now() NOT NULL,
    payload jsonb
);


--
-- Name: evenements_woo_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.evenements_woo_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: evenements_woo_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.evenements_woo_id_seq OWNED BY public.evenements_woo.id;


--
-- Name: interactions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.interactions (
    id integer NOT NULL,
    client_id integer,
    numero_inconnu text,
    type text NOT NULL,
    date_interaction timestamp with time zone DEFAULT now() NOT NULL,
    duree_sec integer,
    contenu text,
    envoye_auto boolean DEFAULT false NOT NULL,
    source_evenement_id bigint,
    email_expediteur text,
    email_destinataire text,
    sujet text,
    gmail_message_id text,
    gmail_thread_id text,
    transfere_par text,
    est_traite boolean,
    qualif_probleme text,
    qualif_issue text,
    qualif_commentaire text,
    CONSTRAINT interactions_check CHECK (((client_id IS NOT NULL) OR (numero_inconnu IS NOT NULL) OR (email_expediteur IS NOT NULL))),
    CONSTRAINT interactions_type_check CHECK ((type = ANY (ARRAY['appel_entrant'::text, 'appel_sortant'::text, 'appel_manque'::text, 'sms_recu'::text, 'sms_envoye'::text, 'mail_recu'::text, 'mail_envoye'::text, 'chat'::text, 'note_vocale'::text])))
);


--
-- Name: interactions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.interactions_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: interactions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.interactions_id_seq OWNED BY public.interactions.id;


--
-- Name: lignes_commande; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.lignes_commande (
    id integer NOT NULL,
    commande_id text NOT NULL,
    woo_line_id text,
    produit text NOT NULL,
    quantite integer DEFAULT 1 NOT NULL,
    prix_unitaire_cts integer NOT NULL
);


--
-- Name: lignes_commande_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.lignes_commande_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: lignes_commande_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.lignes_commande_id_seq OWNED BY public.lignes_commande.id;


--
-- Name: renvois; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.renvois (
    id integer NOT NULL,
    client_id integer,
    transporteur text,
    produits text,
    cause text,
    date_renvoi date,
    statut text DEFAULT 'À expédier'::text,
    sheet_ligne_id text,
    commande_numero text,
    client_nom text,
    traite boolean DEFAULT false NOT NULL
);


--
-- Name: renvois_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.renvois_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: renvois_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.renvois_id_seq OWNED BY public.renvois.id;


--
-- Name: retours; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.retours (
    id integer NOT NULL,
    client_id integer,
    commande_id text,
    transporteur text NOT NULL,
    tracking text,
    motif text NOT NULL,
    statut text DEFAULT 'En transit retour'::text NOT NULL,
    cree_le timestamp with time zone DEFAULT now() NOT NULL,
    produit text,
    date_retour date,
    client_nom text
);


--
-- Name: retours_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.retours_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: retours_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.retours_id_seq OWNED BY public.retours.id;


--
-- Name: sms_sortants; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sms_sortants (
    id bigint NOT NULL,
    numero text NOT NULL,
    texte text NOT NULL,
    motif text NOT NULL,
    cree_le timestamp with time zone DEFAULT now() NOT NULL,
    pris_le timestamp with time zone,
    envoye_le timestamp with time zone,
    tentatives integer DEFAULT 0 NOT NULL,
    erreur text
);


--
-- Name: sms_sortants_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.sms_sortants_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: sms_sortants_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.sms_sortants_id_seq OWNED BY public.sms_sortants.id;


--
-- Name: taches; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.taches (
    id integer NOT NULL,
    client_id integer,
    numero_inconnu text,
    commande_id text,
    type text NOT NULL,
    detail text,
    priorite text DEFAULT 'moyenne'::text NOT NULL,
    statut text DEFAULT 'a_faire'::text NOT NULL,
    cree_le timestamp with time zone DEFAULT now() NOT NULL,
    fait_le timestamp with time zone,
    source_evenement_id bigint,
    interaction_id integer,
    CONSTRAINT taches_check CHECK (((client_id IS NOT NULL) OR (numero_inconnu IS NOT NULL))),
    CONSTRAINT taches_priorite_check CHECK ((priorite = ANY (ARRAY['haute'::text, 'moyenne'::text, 'basse'::text]))),
    CONSTRAINT taches_statut_check CHECK ((statut = ANY (ARRAY['a_faire'::text, 'fait'::text])))
);


--
-- Name: taches_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.taches_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: taches_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.taches_id_seq OWNED BY public.taches.id;


--
-- Name: vue_appels_tasker; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.vue_appels_tasker AS
 WITH evenements_appel AS (
         SELECT evenements_tasker.id,
            evenements_tasker.evenement,
            evenements_tasker.numero,
            evenements_tasker.numero_brut,
            evenements_tasker.recu_le,
            COALESCE(sum(
                CASE
                    WHEN (evenements_tasker.evenement = 'inactif'::text) THEN 1
                    ELSE 0
                END) OVER (ORDER BY evenements_tasker.recu_le, evenements_tasker.id ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), (0)::bigint) AS session
           FROM public.evenements_tasker
          WHERE (evenements_tasker.evenement = ANY (ARRAY['sonnerie'::text, 'decroche'::text, 'inactif'::text]))
        ), sessions AS (
         SELECT evenements_appel.session,
            bool_or((evenements_appel.evenement = 'sonnerie'::text)) AS a_sonne,
            bool_or((evenements_appel.evenement = 'decroche'::text)) AS a_decroche,
            bool_or((evenements_appel.evenement = 'inactif'::text)) AS est_termine,
            min(evenements_appel.recu_le) FILTER (WHERE (evenements_appel.evenement = 'sonnerie'::text)) AS t_sonnerie,
            min(evenements_appel.recu_le) FILTER (WHERE (evenements_appel.evenement = 'decroche'::text)) AS t_decroche,
            max(evenements_appel.recu_le) FILTER (WHERE (evenements_appel.evenement = 'inactif'::text)) AS t_inactif,
            min(evenements_appel.recu_le) AS t_debut,
            (array_agg(evenements_appel.numero ORDER BY evenements_appel.recu_le, evenements_appel.id) FILTER (WHERE (evenements_appel.numero IS NOT NULL)))[1] AS numero,
            (array_agg(evenements_appel.numero_brut ORDER BY evenements_appel.recu_le, evenements_appel.id) FILTER (WHERE (evenements_appel.numero_brut IS NOT NULL)))[1] AS numero_brut,
            min(evenements_appel.id) AS premier_evenement_id
           FROM evenements_appel
          GROUP BY evenements_appel.session
        )
 SELECT session AS appel_id,
    premier_evenement_id,
    numero,
    numero_brut,
        CASE
            WHEN a_sonne THEN 'entrant'::text
            ELSE 'sortant'::text
        END AS sens,
        CASE
            WHEN (NOT est_termine) THEN 'en_cours'::text
            WHEN (a_sonne AND (NOT a_decroche)) THEN 'manque'::text
            WHEN (a_sonne AND a_decroche) THEN 'joint'::text
            ELSE 'sortant'::text
        END AS issue,
    t_debut,
    t_sonnerie,
    t_decroche,
    t_inactif,
        CASE
            WHEN (a_decroche AND est_termine) THEN (t_inactif - t_decroche)
            ELSE NULL::interval
        END AS duree,
        CASE
            WHEN (a_sonne AND est_termine) THEN (COALESCE(t_decroche, t_inactif) - t_sonnerie)
            ELSE NULL::interval
        END AS duree_sonnerie,
    est_termine
   FROM sessions
  ORDER BY t_debut;


--
-- Name: vue_appels_rattaches; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.vue_appels_rattaches AS
 SELECT a.appel_id,
    a.premier_evenement_id,
    a.numero,
    a.numero_brut,
    a.sens,
    a.issue,
    a.t_debut,
    a.t_sonnerie,
    a.t_decroche,
    a.t_inactif,
    a.duree,
    a.duree_sonnerie,
    a.est_termine,
    c.id AS client_id,
    c.nom AS client_nom,
    count(*) OVER (PARTITION BY a.appel_id) AS nb_fiches_rattachees
   FROM (public.vue_appels_tasker a
     LEFT JOIN public.clients c ON ((c.telephone = a.numero)))
  WHERE a.est_termine;


--
-- Name: vue_crm; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.vue_crm AS
 SELECT c.nom,
    c.email,
    c.telephone,
    c.ville,
    cmd.id AS commande,
    cmd.statut,
    cmd.primo,
    ((cmd.total_cts)::numeric / 100.0) AS total_eur,
    cmd.date_commande,
    cmd.maj_le,
    ( SELECT count(*) AS count
           FROM public.lignes_commande l
          WHERE (l.commande_id = cmd.id)) AS nb_produits
   FROM (public.commandes cmd
     JOIN public.clients c ON ((c.id = cmd.client_id)));


--
-- Name: clients id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.clients ALTER COLUMN id SET DEFAULT nextval('public.clients_id_seq'::regclass);


--
-- Name: demandes_chronopost id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.demandes_chronopost ALTER COLUMN id SET DEFAULT nextval('public.demandes_chronopost_id_seq'::regclass);


--
-- Name: evenements_tasker id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.evenements_tasker ALTER COLUMN id SET DEFAULT nextval('public.evenements_tasker_id_seq'::regclass);


--
-- Name: evenements_woo id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.evenements_woo ALTER COLUMN id SET DEFAULT nextval('public.evenements_woo_id_seq'::regclass);


--
-- Name: interactions id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.interactions ALTER COLUMN id SET DEFAULT nextval('public.interactions_id_seq'::regclass);


--
-- Name: lignes_commande id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.lignes_commande ALTER COLUMN id SET DEFAULT nextval('public.lignes_commande_id_seq'::regclass);


--
-- Name: renvois id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.renvois ALTER COLUMN id SET DEFAULT nextval('public.renvois_id_seq'::regclass);


--
-- Name: retours id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.retours ALTER COLUMN id SET DEFAULT nextval('public.retours_id_seq'::regclass);


--
-- Name: sms_sortants id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sms_sortants ALTER COLUMN id SET DEFAULT nextval('public.sms_sortants_id_seq'::regclass);


--
-- Name: taches id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.taches ALTER COLUMN id SET DEFAULT nextval('public.taches_id_seq'::regclass);


--
-- Name: clients clients_email_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.clients
    ADD CONSTRAINT clients_email_key UNIQUE (email);


--
-- Name: clients clients_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.clients
    ADD CONSTRAINT clients_pkey PRIMARY KEY (id);


--
-- Name: commandes commandes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.commandes
    ADD CONSTRAINT commandes_pkey PRIMARY KEY (id);


--
-- Name: demandes_chronopost demandes_chronopost_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.demandes_chronopost
    ADD CONSTRAINT demandes_chronopost_pkey PRIMARY KEY (id);


--
-- Name: evenements_tasker evenements_tasker_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.evenements_tasker
    ADD CONSTRAINT evenements_tasker_pkey PRIMARY KEY (id);


--
-- Name: evenements_woo evenements_woo_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.evenements_woo
    ADD CONSTRAINT evenements_woo_pkey PRIMARY KEY (id);


--
-- Name: interactions interactions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.interactions
    ADD CONSTRAINT interactions_pkey PRIMARY KEY (id);


--
-- Name: lignes_commande lignes_commande_commande_id_woo_line_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.lignes_commande
    ADD CONSTRAINT lignes_commande_commande_id_woo_line_id_key UNIQUE (commande_id, woo_line_id);


--
-- Name: lignes_commande lignes_commande_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.lignes_commande
    ADD CONSTRAINT lignes_commande_pkey PRIMARY KEY (id);


--
-- Name: renvois renvois_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.renvois
    ADD CONSTRAINT renvois_pkey PRIMARY KEY (id);


--
-- Name: renvois renvois_sheet_ligne_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.renvois
    ADD CONSTRAINT renvois_sheet_ligne_id_key UNIQUE (sheet_ligne_id);


--
-- Name: retours retours_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.retours
    ADD CONSTRAINT retours_pkey PRIMARY KEY (id);


--
-- Name: sms_sortants sms_sortants_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sms_sortants
    ADD CONSTRAINT sms_sortants_pkey PRIMARY KEY (id);


--
-- Name: taches taches_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.taches
    ADD CONSTRAINT taches_pkey PRIMARY KEY (id);


--
-- Name: idx_clients_telephone; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_clients_telephone ON public.clients USING btree (telephone);


--
-- Name: idx_commandes_client; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_commandes_client ON public.commandes USING btree (client_id);


--
-- Name: idx_commandes_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_commandes_date ON public.commandes USING btree (date_commande DESC);


--
-- Name: idx_commandes_statut; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_commandes_statut ON public.commandes USING btree (statut);


--
-- Name: idx_commandes_tracking; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_commandes_tracking ON public.commandes USING btree (tracking);


--
-- Name: idx_evenements_commande; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_evenements_commande ON public.evenements_woo USING btree (commande_woo);


--
-- Name: idx_evenements_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_evenements_date ON public.evenements_woo USING btree (recu_le DESC);


--
-- Name: idx_evt_tasker_numero; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_evt_tasker_numero ON public.evenements_tasker USING btree (numero) WHERE (numero IS NOT NULL);


--
-- Name: idx_evt_tasker_recu; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_evt_tasker_recu ON public.evenements_tasker USING btree (recu_le);


--
-- Name: idx_interactions_client_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_interactions_client_date ON public.interactions USING btree (client_id, date_interaction DESC);


--
-- Name: idx_lignes_commande; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_lignes_commande ON public.lignes_commande USING btree (commande_id);


--
-- Name: idx_sms_a_envoyer; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_sms_a_envoyer ON public.sms_sortants USING btree (cree_le) WHERE (envoye_le IS NULL);


--
-- Name: idx_taches_statut; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_taches_statut ON public.taches USING btree (statut, priorite);


--
-- Name: interactions_gmail_message_id_uniq; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX interactions_gmail_message_id_uniq ON public.interactions USING btree (gmail_message_id) WHERE (gmail_message_id IS NOT NULL);


--
-- Name: interactions_gmail_thread_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX interactions_gmail_thread_id_idx ON public.interactions USING btree (gmail_thread_id) WHERE (gmail_thread_id IS NOT NULL);


--
-- Name: renvois_commande_numero_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX renvois_commande_numero_idx ON public.renvois USING btree (commande_numero);


--
-- Name: renvois_date_renvoi_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX renvois_date_renvoi_idx ON public.renvois USING btree (date_renvoi DESC);


--
-- Name: uq_interactions_source; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_interactions_source ON public.interactions USING btree (source_evenement_id, COALESCE(client_id, 0)) WHERE (source_evenement_id IS NOT NULL);


--
-- Name: uq_sms_numero_motif_jour; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_sms_numero_motif_jour ON public.sms_sortants USING btree (numero, motif, (((cree_le AT TIME ZONE 'UTC'::text))::date));


--
-- Name: uq_taches_source; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_taches_source ON public.taches USING btree (source_evenement_id, COALESCE(client_id, 0)) WHERE (source_evenement_id IS NOT NULL);


--
-- Name: commandes commandes_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.commandes
    ADD CONSTRAINT commandes_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE SET NULL;


--
-- Name: demandes_chronopost demandes_chronopost_commande_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.demandes_chronopost
    ADD CONSTRAINT demandes_chronopost_commande_id_fkey FOREIGN KEY (commande_id) REFERENCES public.commandes(id) ON DELETE SET NULL;


--
-- Name: interactions interactions_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.interactions
    ADD CONSTRAINT interactions_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE CASCADE;


--
-- Name: lignes_commande lignes_commande_commande_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.lignes_commande
    ADD CONSTRAINT lignes_commande_commande_id_fkey FOREIGN KEY (commande_id) REFERENCES public.commandes(id) ON DELETE CASCADE;


--
-- Name: renvois renvois_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.renvois
    ADD CONSTRAINT renvois_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE SET NULL;


--
-- Name: retours retours_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.retours
    ADD CONSTRAINT retours_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE CASCADE;


--
-- Name: retours retours_commande_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.retours
    ADD CONSTRAINT retours_commande_id_fkey FOREIGN KEY (commande_id) REFERENCES public.commandes(id) ON DELETE SET NULL;


--
-- Name: taches taches_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.taches
    ADD CONSTRAINT taches_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE CASCADE;


--
-- Name: taches taches_commande_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.taches
    ADD CONSTRAINT taches_commande_id_fkey FOREIGN KEY (commande_id) REFERENCES public.commandes(id) ON DELETE SET NULL;


--
-- Name: taches taches_interaction_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.taches
    ADD CONSTRAINT taches_interaction_id_fkey FOREIGN KEY (interaction_id) REFERENCES public.interactions(id) ON DELETE SET NULL;


--
-- PostgreSQL database dump complete
--

\unrestrict Qu4gTaVUCGMJ021ItMPfnmk120gvV12V7BaclZDditkJNlfAKTnXkCYc5W056Hg

