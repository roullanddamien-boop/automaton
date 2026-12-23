# Automaton — mise en route sur une VM jetable

Ce fork (`roullanddamien-boop/automaton`) corrige trois points de sécurité relevés le 22 décembre 2026 ;
le détail est dans [SECURITY-HARDENING.md](SECURITY-HARDENING.md). **Aucun fonds n'a été engagé, l'agent n'a pas été lancé.**

Reste à faire, et qui ne peut se faire que sur une machine : installer les dépendances, construire, lancer les tests,
puis (plus tard) un essai réel avec un petit budget que vous acceptez de perdre.

## 1. La VM

- Ubuntu 22.04 ou 24.04, 2 vCPU, 4 Go de RAM, 10 Go de disque, jetable (aucune donnée personnelle, aucun accès à votre PC).
- Pas de portefeuille, pas de clé d'API, pas de mot de passe : ces étapes n'en demandent pas.
- Deux comptes distincts si possible : le vôtre pour piloter, et plus tard un utilisateur `automaton` sans privilèges pour l'agent.

## 2. Installation, construction et tests en une commande

Dans la VM :

```bash
git clone https://github.com/roullanddamien-boop/automaton.git
cd automaton
bash scripts/vm-bootstrap.sh
```

Le script installe Node.js 22 et pnpm 10.28.1 (celui du dépôt), clone ou met à jour le fork, lance
`pnpm install`, `pnpm run typecheck`, `pnpm run build` puis `pnpm test`, et écrit tout dans `~/automaton-test.log`.
Il s'arrête au premier échec et rend le code correspondant.

Si le journal se termine par « OK — tous les contrôles sont passés », le fork est testable.
Sinon, transmettez `~/automaton-test.log` : c'est la pièce à analyser.

## 3. Seulement après des tests au vert : premier essai réel

```bash
export AUTOMATON_WALLET_PASSPHRASE='une phrase longue, unique, de 12 caractères minimum'
pnpm run build
node dist/index.js --setup
```

- La phrase secrète se saisit dans la console de la VM, jamais dans un fichier du dépôt ni dans un message.
- Financez le portefeuille avec un montant que vous acceptez de perdre, en USDC sur Base, et rien d'autre.
- Pour approuver un virement au-dessus du seuil (10 $ par défaut) :
  ```bash
  automaton-cli approvals
  automaton-cli approve <id>
  ```

## 4. Ce que ce script ne fait pas

- Il ne lance pas l'agent, ne crée ni n'ouvre de portefeuille.
- Il ne règle rien en amont sur l'hébergement, ne crée aucune facture.
- Les protections ajoutées restent des listes et des contrôles applicatifs : une VM isolée et un utilisateur dédié restent la vraie barrière.
