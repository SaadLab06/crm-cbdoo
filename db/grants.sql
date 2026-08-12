SELECT column_name FROM information_schema.columns
WHERE table_name = 'renvois'
  AND column_name IN ('commande_numero','client_nom','traite');