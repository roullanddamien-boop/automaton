# Automaton — durcissement sécurité (fork Damien Roulland)

Ce fork part du dépôt public `Conway-Research/automaton` (dernier commit amont : 26 août 2026, licence MIT).
Il corrige trois points relevés lors de l'audit statique du 22 décembre 2026. **Aucun fonds n'a été engagé et l'agent n'a pas été lancé.**

## 1. Les règles qui portent les plafonds ne peuvent plus être réécrites par l'agent

`src/self-mod/code.ts` ne protégeait que le moteur de politique et l'index des règles, pas les règles elles-mêmes. Un agent disposant de `edit_own_file` pouvait donc réécrire `agent/policy-rules/financial.ts` pour supprimer ses plafonds.

Corrections :
- tous les fichiers `agent/policy-rules/*.ts` (et leur sortie compilée `.js`) sont protégés, y compris `financial.ts`, `command-safety.ts`, `path-protection.ts`, `rate-limits.ts`, `validation.ts` et `authority.ts` ;
- `agent/spend-tracker.ts`, `agent/transfer-approvals.ts`, `identity/wallet.ts` et `config.ts` sont aussi protégés ;
- les listes de fichiers sensibles incluent `transfer-approvals.json` et `approval.key` ;
- les commandes `exec` qui mentionnent un chemin sensible ou un fichier protégé sont refusées (liste de motifs renforcée dans `command-safety.ts` et en défense en profondeur dans `tools.ts`).

Limite honnête : la protection par liste ne remplace pas un cloisonnement système. Un processus qui exécute réellement des commandes shell arbitraires avec le même utilisateur Unix peut contourner une liste de motifs. Pour tout essai réel : machine virtuelle jetable dédiée, utilisateur `automaton` sans privilèges, code en lecture seule pour cet utilisateur, aucune clé api de production partagée.

## 2. Wallet chiffré au repos

`src/identity/wallet.ts` écrivait la clé privée EVM (ou la clé secrète Solana) en clair dans `~/.automaton/wallet.json`, uniquement protégée par `chmod 0600`.

Corrections :
- chiffrement AES-256-GCM avec une clé dérivée par scrypt (sel aléatoire de 32 octets, IV de 16 octets, tag d'authentification) ;
- phrase secrète lue uniquement dans la variable d'environnement `AUTOMATON_WALLET_PASSPHRASE` (12 caractères minimum) ; elle n'est jamais écrite dans le dépôt ni dans la configuration ;
- fichier écrit atomiquement avec droits `0600` ;
- un portefeuille en clair existant est migré sur place au premier chargement si la variable est présente ;
- sans variable, le runtime refuse désormais de créer ou d'utiliser un portefeuille en clair, avec un message explicite.

Limite honnête : si l'agent tourne dans le même processus/serveur et que la variable d'environnement lui est accessible via un shell, la passphrase est à portée. Le portefeuille doit être financé avec un montant que vous acceptez de perdre, et la passphrase doit être fournie par l'hôte au processus (pas stockée dans un fichier du workspace).

## 3. Une vraie confirmation humaine pour les gros virements

Avant : `requireConfirmationAboveCents` (10 $ par défaut) renvoyait une décision « quarantine » mais `executeTool` refusait tout ce qui n'était pas « allow » ; c'était donc un blocage sans aucun moyen d'approuver. La documentation parlait à tort de confirmation.

Maintenant :
1. un virement `transfer_credits` au-dessus du seuil renvoie `PENDING_APPROVAL` avec un identifiant, sans dépenser ;
2. le créateur, sur l'hôte, lance `automaton-cli approvals` pour voir la demande puis `automaton-cli approve <id>` (ou `reject-transfer <id>`) ;
3. l'approbation est signée par HMAC-SHA256, liée au destinataire et au montant exacts, valable 15 minutes et utilisable une seule fois ;
4. l'agent retire alors l'outil en passant `approval_id` ; le code vérifie la signature, l'expiration, le destinataire et le montant avant d'exécuter le virement. Une tentative avec un identifiant inventé, expiré, déjà utilisé ou portant sur un autre montant est bloquée.

Les autres plafonds (par virement, par heure, par jour, réserve minimale, paiement x402) restent appliqués par le moteur de politique avant tout traitement.

## Mise en route prudente

```bash
export AUTOMATON_WALLET_PASSPHRASE='une-phrase-longue-et-unique'
# sur une VM jetable, avec un petit budget que vous acceptez de perdre
npm install && npm run build
node dist/index.js --setup
```

Pour approuver un virement, depuis la console hôte (pas depuis l'agent) :
```bash
automaton-cli approvals
automaton-cli approve <id>
```

## Ce qui n'a pas été vérifié

- `npm install` et la suite de tests n'ont pas pu être exécutés dans l'environnement de préparation (pas de réseau pour les dépendances) ; seuls des contrôles de syntaxe ont été faits. Lancez `npm test` sur la VM avant tout usage.
- Aucun essai réel avec de l'argent, aucun déploiement, aucune facture d'hébergement.
- Le dépôt amont n'a pas été modifié et aucune pull request n'a été envoyée.


## Mise en route sur une VM jetable

Voir [MISE-EN-ROUTE-VM.md](MISE-EN-ROUTE-VM.md) : `bash scripts/vm-bootstrap.sh` installe Node.js 22 et pnpm 10.28.1, clone le fork, puis lance `pnpm run typecheck`, `pnpm run build` et `pnpm test` (journal dans `~/automaton-test.log`).
