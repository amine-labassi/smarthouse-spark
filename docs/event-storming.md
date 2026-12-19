# Event Storming — SmartHouse

## Périmètre et méthode

Cette cartographie est reconstruite à partir du code présent dans le dépôt, principalement :

- `mobile/src/pages/login/`, `mobile/src/pages/menu/` et `mobile/src/pages/zone/`
- `mobile/src/config/`
- `backend/app.js`, `backend/routes/` et `backend/middlewares/auth.js`
- `backend/managers/`
- `backend/arduino/` et `backend/util/WebSocketService.js`

Il s'agit d'une lecture du comportement implémenté, pas du compte rendu d'un atelier avec les utilisateurs métier. Les événements métier nommés ci-dessous sont des **événements conceptuels** utiles à la compréhension du domaine. Le code ne les publie ni ne les persiste sous cette forme : il traite les commandes directement, conserve l'état dans un objet partagé en mémoire et transmet des instantanés JSON.

## Légende

| Notation | Signification |
|---|---|
| Commande | Intention demandée par un acteur ou un système |
| Événement métier conceptuel | Fait métier qui résulterait de la commande si elle réussissait |
| Échange technique observé | Appel HTTP, trame série ou instantané WebSocket visible dans le code |
| État | Donnée modifiable conservée en mémoire ou côté mobile |
| Point d'attention | Limite, hypothèse ou comportement à confirmer |

## Vue d'ensemble du domaine

```mermaid
flowchart LR
  person["Habitant"]
  mobile["Application mobile<br/>Ionic / Angular"]
  access["Accès et authentification"]
  home["Pilotage de la maison"]
  hardware["Adaptation matérielle<br/>ports série"]
  arduino["Arduino"]
  devices["Équipements<br/>lampes · fenêtres · climatiseurs"]
  state["Configuration et état en mémoire<br/>zones et équipements"]
  push["Diffusion d'état<br/>WebSocket"]

  person -->|"Configure un serveur<br/>et se connecte"| mobile
  mobile -->|"POST /login"| access
  access -->|"JWT"| mobile
  mobile -->|"Commandes REST avec JWT"| home
  home -->|"Lit la configuration<br/>et délègue"| state
  home -->|"Commandes d'équipement"| hardware
  hardware <-->|"Série"| arduino
  arduino --> devices
  hardware -->|"Retour série pour lampes<br/>et climatiseurs"| state
  state -->|"Instantané périodique"| push
  push -->|"WSS"| mobile
  mobile -->|"Met à jour les vues<br/>via le bus d'événements local"| person
```

## Contextes délimités observés

| Contexte | Responsabilité visible dans le code | Composants principaux |
|---|---|---|
| Application mobile | Choisir le serveur, se connecter, afficher les zones et envoyer les commandes de pilotage | Pages Ionic, modèles, `SmartHouseAppBroadcaster` |
| Accès API | Vérifier le mot de passe de connexion et vérifier le JWT des routes `/api` | `routes/index.js`, `middlewares/auth.js` |
| Catalogue et état de la maison | Décrire les zones et équipements et exposer leur état courant | `arduino/SmarthouseConfig.js`, route `/api/status` |
| Pilotage des équipements | Traduire les requêtes des routes en appels aux gestionnaires | `routes/lamps.js`, `routes/windows.js`, `routes/coolers.js`, `managers/` |
| Adaptation matérielle | Détecter les ports série, envoyer des trames et lire des retours | `ArduinoConfig.js`, `WindowWorker.js` |
| Distribution d'état | Envoyer régulièrement la configuration/état aux clients WebSocket connectés | `routes/any.js`, `WebSocketService.js` |

Ces contextes sont une proposition de lecture du code et non des services ou modules indépendants déjà déployables.

## Parcours principaux

### Connexion et chargement de la maison

```mermaid
sequenceDiagram
  actor Habitant
  participant App as Application mobile
  participant API as API HTTPS
  participant Auth as Authentification
  participant Etat as Configuration en mémoire
  participant WS as Service WebSocket

  Habitant->>App: Saisit le mot de passe et choisit le serveur
  App->>API: POST /login
  API->>Auth: Vérifie le mot de passe
  alt Identifiants acceptés
    Auth-->>App: JWT (durée configurée à 1 heure)
    App->>WS: Ouvre wss://<serveur>
    App->>API: GET /api/status avec Authorization
    API->>Etat: Lit les zones et équipements
    Etat-->>App: Instantané JSON
    loop Périodiquement (3 s par défaut)
      WS-->>App: Instantané JSON des zones
      App->>App: Émet configObject sur le bus local
      App->>Habitant: Rafraîchit les vues abonnées
    end
  else Identifiants refusés
    Auth-->>App: HTTP 401
    App-->>Habitant: Signale l'indisponibilité/erreur de connexion
  end
```

La connexion WebSocket est ouverte après le succès de `/login`. Dans le code parcouru, le JWT est ajouté par l'intercepteur HTTP aux requêtes qui ne se terminent pas par `/login`; aucun mécanisme d'authentification WebSocket n'est visible.

### Commande d'un appareil

```mermaid
sequenceDiagram
  actor Habitant
  participant App as Application mobile
  participant API as Route REST protégée
  participant Manager as Gestionnaire d'équipement
  participant Serie as Adaptateur série
  participant Arduino
  participant Etat as État en mémoire
  participant WS as Diffusion WebSocket

  Habitant->>App: Demande une action sur un équipement
  App->>API: GET /api/{type}/{zone}/{identifiant}/{action}
  API->>API: Vérifie le JWT
  API->>Manager: Résout équipement et délègue
  Manager->>Serie: Écrit une trame de commande
  Serie->>Arduino: Envoi sur port série
  API-->>App: Réponse HTTP de succès immédiate
  Arduino-->>Serie: Retour série (selon l'équipement)
  Serie->>Etat: Met à jour certains états
  loop Diffusion périodique
    WS-->>App: Instantané des zones
  end
```

La réponse HTTP indique que le gestionnaire a été appelé; elle ne constitue pas, à elle seule, une confirmation que l'Arduino a exécuté l'action. Le flux de retour série qui met à jour l'état est visible pour les lampes et climatiseurs, pas pour l'état de position des fenêtres.

## Commandes et événements métier conceptuels

Les noms d'événements sont au passé pour décrire le résultat métier attendu. Ils **ne correspondent pas à des événements émis par le système actuel**.

| Acteur / déclencheur | Commande (observée ou reconstruite) | Événement métier conceptuel si confirmé | Échange / effet actuellement observé |
|---|---|---|---|
| Habitant | Se connecter au serveur | `SessionOuverte` | `POST /login`; le backend renvoie un JWT si le mot de passe correspond |
| Application mobile | Charger l'état de la maison | `ÉtatDeMaisonConsulté` | `GET /api/status`; renvoie la configuration/état présent en mémoire |
| Habitant | Allumer ou éteindre une lampe | `LampeAllumée` / `LampeÉteinte` | `GET /api/lamps/:zoneid/:id/on|off`; écriture série via `LampsManager` |
| Habitant | Ouvrir ou fermer une fenêtre | `FenêtreOuvertureDemandée` / `FenêtreFermetureDemandée` | `GET /api/windows/:zoneid/:id/open|close`; commande temporisée via `WindowWorker` |
| Habitant | Arrêter une fenêtre | `ArrêtDeFenêtreDemandé` | `GET /api/windows/:zoneid/:id/stop`; incrémente un compteur de contrôle et envoie une commande série |
| Habitant | Positionner une fenêtre à un pourcentage | `PositionDeFenêtreDemandée` | `GET /api/windows/:zoneid/:id/open/:val`; séquence de fermeture puis ouverture temporisée |
| Habitant | Allumer ou éteindre un climatiseur | `ClimatiseurAllumé` / `ClimatiseurÉteint` | `GET /api/coolers/:zoneid/:id/on|off`; écriture série via `CoolersManager` |
| Port série | Recevoir une trame d'état | `ÉtatD'ÉquipementActualisé` | Le parseur met à jour les champs `status` des lampes et climatiseurs correspondants |
| Serveur | Publier périodiquement l'état | `ÉtatDeMaisonDiffusé` | WebSocket envoie un instantané JSON (3 s par défaut, réglable via `NOTIF_DELAY`) |

### Commandes globales visibles dans les routes

Les routes déclarent aussi des commandes globales `/api/lamps/on|off`, `/api/coolers/on|off` et `/api/windows/open|close`. Les gestionnaires associés sont actuellement vides ou commentés pour ces opérations globales : ne pas les considérer comme des capacités fonctionnelles confirmées.

## Modèle métier implicite

```mermaid
classDiagram
  class Maison {
    zones
  }
  class Zone {
    id
    title
  }
  class Lampe {
    identifier
    idMateriel
    arduino
    status
  }
  class Fenetre {
    identifier
    idMateriel
    arduino
    upTime
    downTime
    pointer
  }
  class Climatiseur {
    identifier
    idMateriel
    arduino
    status
  }
  class Arduino {
    address
    serialNumber
  }

  Maison "1" o-- "*" Zone
  Zone "1" o-- "*" Lampe
  Zone "1" o-- "*" Fenetre
  Zone "1" o-- "*" Climatiseur
  Lampe "*" --> "1" Arduino : configuration
  Fenetre "*" --> "1" Arduino : configuration
  Climatiseur "*" --> "1" Arduino : configuration
```

Le modèle est une structure de configuration JavaScript (`SmarthouseConfig.js`), pas un modèle persistant. La clé `identifier` sert à retrouver un équipement dans une zone via l'API; les champs `id` et `arduino` servent aussi au pilotage matériel. Les relations exactes avec les cartes doivent être vérifiées sur l'installation physique.

## Règles et décisions à clarifier

### Règles déduites du code

- Toute route montée sous `/api` passe par le middleware JWT; `/login` est monté séparément.
- Le JWT est signé avec le mot de passe de l'application et expire après une heure.
- Les commandes de lampes, fenêtres et climatiseurs sont adressées par zone et identifiant.
- L'état partagé est en mémoire dans la configuration chargée par le backend; aucune base de données ni journal d'événements n'est visible.
- Les retours série sont parsés pour mettre à jour l'état booléen des lampes et climatiseurs.
- Les fenêtres utilisent des durées configurées et un `pointer` pour invalider certaines temporisations lorsque survient une commande ultérieure.
- L'état est diffusé à tous les clients WebSocket connectés, indépendamment de la route REST de consultation.

### Questions métier / points d'attention

1. **Confirmation d'exécution** — Faut-il distinguer « commande acceptée », « commande envoyée » et « état matériel confirmé » ?
2. **État des fenêtres** — Quelle source de vérité doit confirmer leur ouverture, fermeture ou position ? Aucun retour de position n'est modélisé ici.
3. **Persistance** — L'état doit-il survivre au redémarrage du backend ? Le dépôt ne montre pas de persistance.
4. **Historique** — Faut-il enregistrer qui a commandé quoi, quand, et avec quel résultat ? Aucun historique métier n'est visible.
5. **Commandes globales** — Les actions « tout allumer/éteindre/ouvrir/fermer » doivent-elles être prises en charge ? Les méthodes correspondantes ne font actuellement pas le pilotage attendu.
6. **Protocoles d'écriture** — Les routes qui modifient l'état utilisent `GET`; faut-il les migrer vers `POST` ou `PUT` pour rendre les effets de bord explicites ?
7. **Diffusion** — Les clients doivent-ils recevoir un instantané complet périodique ou des changements ciblés déclenchés par des événements ?
8. **Autorisation WebSocket** — Les connexions WebSocket doivent-elles être authentifiées et/ou limitées à une maison ou à un utilisateur ?

## Écarts entre l'intention et la confirmation réellement disponible

- **Pas d'Event Sourcing** : pas d'Event Store, de bus d'événements métier serveur, ni de reconstruction de l'état depuis un historique.
- **Pas de preuve d'exécution dans la réponse API** : les routes répondent immédiatement après l'appel du gestionnaire; les gestionnaires retournent souvent un succès local sans attendre de confirmation matérielle.
- **État partiel** : les retours du port série mettent à jour lampes et climatiseurs; le modèle de fenêtre n'expose pas de statut comparable.
- **Instantanés, pas événements différentiels** : la diffusion WebSocket envoie une copie sérialisée des zones à intervalle régulier.
- **Commandes globales incomplètes** : les routes sont présentes mais leurs gestionnaires globaux sont vides ou commentés.

Ces écarts doivent guider toute évolution vers un modèle événementiel : ne publier un événement métier de réussite qu'à partir d'un retour matériel suffisamment fiable; sinon nommer l'événement comme une demande ou une commande acceptée.
