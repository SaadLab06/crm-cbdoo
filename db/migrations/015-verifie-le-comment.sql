-- =====================================================================
-- 015 — corriger le COMMENT de livre_confirme_verifie_le
-- =====================================================================
--
-- CE QU'ELLE FAIT
--   UNE instruction COMMENT ON COLUMN. Aucune colonne, aucune contrainte,
--   aucune vue, aucune donnee. Elle ne modifie AUCUN comportement.
--
-- POURQUOI ELLE EXISTE QUAND MEME
--   Le COMMENT pose par la migration 011 decrit une regle que le code ne
--   suit plus — et qu'il n'aurait jamais du suivre. Un commentaire faux en
--   base est pire qu'un commentaire absent : il se lit depuis DBeaver, sans
--   le depot, par quelqu'un qui n'a aucune raison d'en douter.
--
-- CE QU'IL DISAIT, ET POURQUOI C'ETAIT FAUX
--   « pose selon la meme regle que colis.dernier_check_le : seulement
--     quand l'API a rendu une reponse EXPLOITABLE ».
--
--   Cette regle a ete recopiee du polling Chronopost/GLS, ou elle est
--   juste : la-bas, l'ABSENCE de marque EST l'alarme, parce que le colis
--   reste 'en_cours' et repasse au tour suivant.
--
--   Ici elle tue le signal au lieu de le donner. `verifie_le` ne classe
--   rien : il dit « J'AI REGARDE ». C'est vrai meme quand on n'a pas
--   compris la reponse. Confondre « je ne sais pas interpreter » avec
--   « je n'ai pas regarde » a rendu un bug invisible pendant une
--   execution entiere — le 22/08/2026, `status` s'est revele etre un
--   TABLEAU, les cinq colis sont partis dans une branche silencieuse, et
--   rien nulle part ne permettait de distinguer « interroge, pas encore
--   arrive » de « jamais interroge ».
--
--   Trois consequences, toutes constatees :
--     - l'ORDER BY sur verifie_le NULLS FIRST devenait inutile ;
--     - les memes colis auraient ete reinterroges deux fois par jour
--       indefiniment ;
--     - le temoin de quota epuise n'aurait jamais rien dit.
--
-- LA REGLE CORRIGEE, telle que le noeud l'applique desormais : verifie_le
-- se pose des que l'API a REPONDU et que l'origine du colis est connue —
-- livraison trouvee ou non, code compris ou non. Le seul cas sans ecriture
-- est celui ou l'on ne sait pas de quel colis il s'agit : il n'y a alors
-- rien a mettre a jour, et il est journalise.
--
-- OU LA JOUER, ET QUAND
--   Sur crm_cbdoo, en 'postgres'. Instantanee, aucun verrou notable.
--   *** ELLE N'EST PAS ORDONNEE PAR RAPPORT AU DEPLOIEMENT. *** Un
--   commentaire ne change aucun comportement : avant, apres, ou trois
--   jours plus tard, cela ne fait aucune difference pour l'appli ni pour
--   n8n. Elle ne doit bloquer aucune sequence.
--
-- RETOUR ARRIERE
--   Rejouer le COMMENT ON COLUMN de db/migrations/011, section 1.
--   Aucun interet, mais c'est reversible.
-- =====================================================================

COMMENT ON COLUMN public.commandes.livre_confirme_verifie_le IS
    'Derniere interrogation de l''API Colissimo pour cette commande. '
    'POSEE DES QUE L''API A REPONDU et que l''origine du colis est connue : '
    'livraison trouvee ou non, code de retour compris ou non. '
    'UNE REPONSE INCOMPRISE RESTE UNE REPONSE — ne pas confondre « je ne '
    'sais pas interpreter » avec « je n''ai pas regarde ». Le COMMENT pose '
    'par la migration 011 disait l''inverse (« seulement quand la reponse '
    'est exploitable »), regle recopiee a tort du polling Chronopost/GLS ; '
    'elle a rendu un bug invisible le 22/08/2026 et est corrigee ici. '
    'C''est cette colonne qui distingue « interroge, pas encore arrive » de '
    '« jamais interroge », qui rend utile l''ORDER BY ... NULLS FIRST du '
    'workflow de rattrapage, et qui fait parler le temoin de quota epuise. '
    'Seul cas sans ecriture : origine du colis inconnue — il n''y a alors '
    'rien a mettre a jour, et c''est journalise.';


-- =====================================================================
-- CONTROLE.
-- =====================================================================

-- 1) LE COMMENTAIRE EST BIEN CELUI-CI. Attendu : les deux a true.
SELECT
    col_description('public.commandes'::regclass,
        (SELECT ordinal_position FROM information_schema.columns
          WHERE table_name = 'commandes'
            AND column_name = 'livre_confirme_verifie_le')::int)
        ILIKE '%DES QUE L''API A REPONDU%'                    AS regle_corrigee_presente,
    col_description('public.commandes'::regclass,
        (SELECT ordinal_position FROM information_schema.columns
          WHERE table_name = 'commandes'
            AND column_name = 'livre_confirme_verifie_le')::int)
        NOT ILIKE '%seulement quand l''API a rendu une reponse EXPLOITABLE%'
                                                              AS ancienne_regle_absente;
