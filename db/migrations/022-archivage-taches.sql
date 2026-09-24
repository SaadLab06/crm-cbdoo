-- =====================================================================
-- 022 — taches : statut « archivee », et archivage des vieilles taches
-- =====================================================================
--
-- CE QU'ELLE FAIT, EN UNE SEULE TRANSACTION
--   1. elargit taches_statut_check : a_faire | fait | archivee ;
--   2. AFFICHE ce qui va etre archive (un SELECT, lisible dans DBeaver
--      avant que la suite ne s'execute — en autocommit, DBeaver joue les
--      instructions une par une : lire le resultat, puis laisser finir) ;
--   3. archive les taches encore a faire trop vieilles ;
--   4. ecrit une ligne journal_actions par tache archivee (action
--      « archivage_auto »).
--   Aucune tache n'est supprimee. « archivee » n'est ni « fait » ni
--   « a faire » : hors de la file du jour et des compteurs, visible dans
--   l'onglet Historique, desarchivable d'un clic (PATCH statut a_faire).
--
-- POURQUOI ELLE EXISTE
--   Fix du 24/09/2026 : la file du jour de Jay traine des appels de
--   bienvenue et des rappels vieux de plusieurs semaines, crees avant que
--   le CRM soit reellement utilise. Les fermer en « fait » mentirait ;
--   les laisser noie ce qui compte. On les range.
--
-- LES SEUILS (jours calendaires depuis cree_le)
--   appeler_nouveau : 14      rappeler : 7      a_completer : JAMAIS
--   Ils sont ECRITS ICI, dans le CTE `seuils` en tete de chaque bloc — du
--   SQL ne peut pas lire config-metier.js, ou les memes valeurs vivent
--   (JOURS_ARCHIVAGE_TACHES) pour l'appli. Changer l'un sans l'autre
--   est possible, et c'est dit la-bas aussi. `a_completer` n'est pas
--   dans le CTE : ce qui n'y est pas n'est jamais archive.
--
-- commande_id DANS LE JOURNAL
--   journal_actions.commande_id a une cle etrangere vers commandes. On ne
--   copie l'identifiant de la tache que s'il existe encore dans commandes
--   (taches.commande_id est en ON DELETE SET NULL, il peut aussi etre
--   NULL), sinon NULL — le detail nomme la tache de toute facon.
--
-- APPLICATION
--   psql "postgres://postgres@127.0.0.1:5432/crm_cbdoo" \
--        -f db/migrations/022-archivage-taches.sql
--   Rien a rejouer dans grants.sql (aucun objet nouveau).
-- =====================================================================

BEGIN;

-- 1. La contrainte. Meme nom qu'avant, une valeur de plus.
ALTER TABLE public.taches DROP CONSTRAINT IF EXISTS taches_statut_check;
ALTER TABLE public.taches ADD CONSTRAINT taches_statut_check
    CHECK (statut = ANY (ARRAY['a_faire'::text, 'fait'::text, 'archivee'::text]));

COMMENT ON COLUMN public.taches.statut IS
    'a_faire | fait | archivee (migration 022). archivee = rangee sans etre faite : hors de la file du jour et des compteurs, visible dans l''onglet Historique, remise en a_faire d''un clic.';

-- 2. CE QUI VA ETRE ARCHIVE — a lire avant de laisser finir.
WITH seuils(type, jours) AS (VALUES ('appeler_nouveau', 14), ('rappeler', 7))
SELECT t.type, s.jours AS seuil_jours, count(*) AS a_archiver,
       min(t.cree_le)::date AS plus_ancienne, max(t.cree_le)::date AS plus_recente
  FROM public.taches t
  JOIN seuils s ON s.type = t.type
 WHERE t.statut = 'a_faire'
   AND t.cree_le < now() - (s.jours || ' days')::interval
 GROUP BY t.type, s.jours
 ORDER BY t.type;

-- 3 + 4. L'archivage, et sa trace, en une instruction.
WITH seuils(type, jours) AS (VALUES ('appeler_nouveau', 14), ('rappeler', 7)),
archivees AS (
    UPDATE public.taches t
       SET statut = 'archivee'
      FROM seuils s
     WHERE s.type = t.type
       AND t.statut = 'a_faire'
       AND t.cree_le < now() - (s.jours || ' days')::interval
    RETURNING t.id, t.type, t.commande_id, t.client_id, t.cree_le, s.jours
)
INSERT INTO public.journal_actions (utilisateur, commande_id, commande_numero, action, motif, detail)
SELECT 'migration 022',
       CASE WHEN EXISTS (SELECT 1 FROM public.commandes c WHERE c.id = a.commande_id)
            THEN a.commande_id END,
       COALESCE((SELECT c.numero_affiche FROM public.commandes c WHERE c.id = a.commande_id),
                a.commande_id),
       'archivage_auto',
       a.type,
       'Tâche #' || a.id || ' (' || a.type || ') créée le '
           || to_char(a.cree_le AT TIME ZONE 'Europe/Paris', 'DD/MM/YYYY')
           || ', archivée : plus de ' || a.jours || ' jours sans être faite'
  FROM archivees a;

COMMIT;

-- ---------------------------------------------------------------------
-- VERIFICATION, a lancer apres coup.
-- Attendu : la contrainte accepte archivee (t), et les deux comptes se
-- correspondent (taches archivees = lignes de journal archivage_auto).
-- ---------------------------------------------------------------------
SELECT pg_get_constraintdef(oid) ILIKE '%archivee%' AS contrainte_ok
  FROM pg_constraint WHERE conname = 'taches_statut_check';
SELECT (SELECT count(*) FROM public.taches WHERE statut = 'archivee') AS taches_archivees,
       (SELECT count(*) FROM public.journal_actions WHERE action = 'archivage_auto') AS lignes_journal,
       (SELECT count(*) FROM public.taches WHERE statut = 'archivee' AND type = 'a_completer') AS a_completer_archivees_DOIT_ETRE_0;
