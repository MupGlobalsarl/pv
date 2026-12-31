# MupSOLAR – règles du dépôt (à lire avant toute modification)

Application de dimensionnement photovoltaïque de **MUPGLOBAL SARL** (Lubumbashi, RD Congo), vendue sous licence.
Publiée par GitHub Pages : chaque `git push` sur `main` part chez **tous les clients** à leur prochaine ouverture avec Internet.

## Règle n° 1 : tester avant de publier

```
node tests/verifier.js
```

- Il faut « ✓ Tous les contrôles sont bons » (code de sortie 0). Sinon, **ne pas publier**.
- Le contrôle prend environ 1 minute : il calcule près de 5 000 projets sur tout le catalogue et dessine les schémas.
- Pour **chaque bug corrigé**, ajouter dans `tests/verifier.js` le contrôle qui l'aurait détecté, puis vérifier qu'il échoue sur l'ancienne version (`git show <commit>:index.html`).
- Ne jamais publier sans le « oui » explicite du propriétaire (Directeur général de MUPGLOBAL SARL).

## Structure

Tout est dans `index.html` (≈ 1,7 Mo, un seul fichier).

- **Moteur** : `function compute(S)` calcule `R` à partir du projet `S`. C'est la **seule source** des nombres (strings, MPPT, câbles, calibres, Ucpv…).
- **Catalogue** : `CAT.hyb` (onduleurs hybrides), `CAT.mppt` (régulateurs Victron), `CAT.inv` (Victron), `CAT.bat`, `PANELS`.
  Il est complété par **plusieurs blocs successifs** `(function () { … })();`, et certains blocs **modifient** les précédents.
  Exemple : tous les `Hanchu ESS HESS-HY-S-*` passent à 16 A par MPPT. Avant de changer une fiche, chercher toutes les lignes qui la touchent.
  - Colonnes de `CAT.hyb` : modèle, marque, phases, tension batterie, puissance continue, pointe, puissance PV retenue (1,3 × nominale, règle MUPGLOBAL), tension PV max, MPPT min, MPPT max, **nombre de MPPT**, courant PV par MPPT, courant de charge max, prix indicatif USD.
  - Colonnes de `PANELS` : référence, marque, gamme, Wc, Voc, Vmp, Isc, Imp, coef. Voc, coef. P…
- **Le même résultat est dessiné à plusieurs endroits.** Toute modification du calcul doit être reportée dans chacun :
  - `unifilaireMobileSVG` : schéma unifilaire sur téléphone (Plus › Schéma unifilaire) ;
  - `unifilaireSVG` : schéma PDF du dossier technique ;
  - schéma de connexion en photos, vue 3D, simulation, formules de calcul (`fxRow`), devis (tableau `it`).
  Ces dessins doivent **lire `R`**, jamais refaire le calcul eux-mêmes.
- **Visuel du projet, local technique** (`visLocal`) : vraies photos du catalogue. Toute nouvelle photo d'onduleur, de régulateur ou de batterie doit avoir sa proportion largeur/hauteur dans `VIS_AR` (et dans `VIS_STK` si elle montre plusieurs modules empilés). Le test le vérifie.
- **Protections, câbles, accessoires** : `accAll()` (onglets `prot`, `cab`, `acc` du catalogue). Une vraie photo par article (`img/ac_*`), jamais de dessin ; `k` relie l'article aux lignes du devis. Les quantités et calibres viennent de `R.devis`, jamais recalculés.
- **Photos des appareils** (écran Appareils, `AP_IMG`, `AP_RULES`, `img/ap_*`) : le nom saisi choisit la photo, dans les trois langues ; la première règle qui convient l'emporte. Seulement des photos sous licence libre, citées dans `AP_CREDITS`. Le test vérifie chaque appareil proposé.
- **Fond des photos d'appareils** : demande du propriétaire du 29/12/2026, jamais de fond blanc (les appareils blancs disparaissent) ; photos détourées sur fond vert-gris moyen.
- **Photo HD et fiche technique des appareils** (demande du propriétaire du 30/12/2026, `AP_HD`, `AP_FT`, `img/hd/`, `hzFit`, `hzZoom`) : toucher la photo ouvre la photo HD ; un seul coefficient de zoom pour la largeur et la hauteur, jamais de déformation. Chaque photo d'`AP_IMG` a sa photo HD (largeur et hauteur réelles du fichier) et sa fiche. La fiche est celle de l'appareil **photographié** (plaque visible, vendeur ou fabricant, source citée) ; une valeur introuvable est « non publiée », jamais inventée, et la fiche n'entre jamais dans le calcul. Les photos HD sont listées dans `img/hd.json`, **pas** dans `img/list.json` (données mobiles des clients).
- **Appareils que l'on tourne** (`AP_TR`, `img/at_*`, même fenêtre que le catalogue : `v3dOpen("ap:clé")`) : tour complet, plusieurs photos, ou volume habillé de photos (`m: "b"`, ou `m: "g"` : forme construite en centimètres dans `APF`). **Jamais une photo unique étirée en épaisseur** : elle se déforme en tournant (vidéo du propriétaire du 30/12/2026). Une face sans photo n'est jamais présentée comme une photo. Toute photo d'`AP_IMG` doit avoir sa vue dans `AP_TR` (vérifié par le test).
- **Protections, câbles et accessoires que l'on tourne** (demande du propriétaire du 30/12/2026, bloc `/*ACCES3D*/`, `accTour(nom)`, clé `c_` + nom de la photo `img/ac_*`) : même fenêtre que les appareils (photo HD, fiche, rotation). `AC_HD` = photos, `AC_TR` = faces redressées depuis les vraies photos, `ACF` = volume. Tout nouvel article de `accAll` doit y être ajouté (vérifié par le test). Fichiers `img/hd/ac_*` et `img/hd/at_*`, dans `img/hd.json` seulement. Les faces sans photo restent annoncées « forme reconstituée » (`v` vide = article entièrement dessiné). Sous 950 points, l'onglet dit « Photo » et non « Photo HD ». Numéros de série, mots de passe Wi-Fi et codes-barres floutés.
- **Maison du client** (écran Visuel du projet, `S.maison`, bloc `/*MAISON*/`, même fenêtre que les appareils : `v3dOpen("maison")`) : demande du propriétaire du 30/12/2026, la maison du client tourne avec toutes ses vues (avant, droite, arrière, gauche, dessus, ensemble). L'utilisateur ajoute les photos de tous les côtés, l'application trouve les murs (`msMurAuto`), redresse et assemble (`msAsm`), puis il pose les panneaux au doigt (`msPoser`, `S.maison.pl`). Une détection peu sûre est toujours signalée ; une dimension saisie (`S.maison.m`) n'est jamais remplacée ; une façade sans photo est dessinée et la légende le dit. Le nombre de panneaux vient de `R.NMOD` ; ceux qui ne tiennent pas sur le pan sont montrés au sol, jamais cachés. Un nouveau projet ne reprend jamais la maison de l'ancien client.
- **Traductions** : dictionnaires `I18N_EN` et `I18N_SW` (une ligne JSON chacun). Les nombres d'un texte deviennent `{0}`, `{1}`… dans la clé. Tout nouveau texte affiché doit y être ajouté.
- **Version** : à chaque publication, mettre le même numéro `AAAAMMJJHHMM` dans `APP_BUILD` (index.html), `CACHE` (sw.js) et `build` (version.json), et ajouter une note en tête d'`APP_NOTES` et de `version.json`. Le test vérifie que les trois numéros concordent.

- **Bande des nouveautés** (écran Résultats, `BANDE_MAJ`) : à chaque mise à jour de photos ou de modèles, ajouter en tête quelques lignes `[version, référence, genre]` et retirer les plus anciennes (une vingtaine au maximum).
- **Un grand cadre à deux onglets** (écran Résultats, `bandes`, choix du propriétaire du 28/12/2026) : « Mon projet » et « Nouveautés », modèle fourni par le propriétaire le 29/12/2026 : fond vert, vague jaune et claire, matériel **entier** à droite (jamais caché par un bouton), flèches rondes, un trait par image et compteur, 5 s par image.
- **Plaque technique** (vue tournante, `v3dLabel`, `V3_PLQ`, `V3_MARQ`) : décision du propriétaire du 29/12/2026, la fiche est sur le **côté droit** de l'appareil, au nom de sa marque, jamais au dos (sauf panneaux ; côté gauche si les bornes occupent le côté droit). Si la vraie photo du côté montre la plaque d'origine, on n'ajoute rien. Jamais de numéro de série, code-barres, logo copié ou marque de certification sur une plaque dessinée.
- **Pièces qui dépassent dans la vue tournante** (`v3dPieces`, `v3dVolume`) : interrupteurs, pattes et poignées sont des volumes collés au boîtier, jamais masqués selon l'angle (bug du 30/12/2026) ; seules les pièces du bas s'effacent peu à peu quand on regarde les bornes. La plaque technique évite ces pièces (`v3dLibre`).
- **Photos HD de la vue tournante** (demande du propriétaire du 30/12/2026, `V3D_HD`, `img/hd/v_*`) : même cadrage exact que la photo du catalogue, listées dans `img/hd.json` seulement ; à faire marque après marque depuis les images officielles. Vérifier la **vraie** taille du fichier d'origine et comparer la finesse avec l'ancienne photo : un nom en « scaled » ou un simple agrandissement n'est pas une photo HD (erreur du 30/12/2026 sur Deye, dont le site ne donne que 1 200 points).
- **Bornes HD** (`V3D_BH`, `img/hd/v_*_b`) : même cadrage que la petite photo `b`, qui reste la photo de secours hors connexion. Toujours flouter clés Wi-Fi, numéros de série et codes-barres. Chez Victron, le fichier « left » montre souvent le côté **droit** vu de face : se fier à l'image, pas au nom. Lire aussi l'étiquette photographiée : celle du SmartSolar 150/45 (côté gauche) est celle du 150/35 (35 A), donc non utilisée ; 150/60 et 250/60 gardent des côtés reconstitués pour la même raison (étiquette 70 A).
- **Bornes sur le dessus** (`V3D_X`, `t` = vraie photo du dessus en 1024 × 512, bord avant en bas ; `p` = relief de chaque borne, [gauche, arrière, droite, avant, hauteur] mesurés sur cette photo) : le relief remplace les pièces devinées depuis la photo de face. Ajouter la photo à `V3_OU.t`. Batteries Deye SE-F : vues empilées de deyeess.com, à retourner de 180°.
- **Vrai dos sans bornes** (`V3D_X`, `q: 1`) : à mettre quand le dos est photographié mais que les bornes sont ailleurs ; sinon le bouton dit à tort « Bornes (au dos) ». (`s` = couleur du coffret, Risen.)
- **Bornes sur le côté droit** (`V3D_X`, `R` = vraie image, `r` = légende, `e` = zone agrandie par le bouton « Bornes » ; ajouter la photo à `V3_OU.R`, la plaque passe à gauche). Image de côté de plus de 512 points de large : dessinée en 1024 × 2048. **Pylontech Force L2** : la notice officielle écrit D− sur la borne orange et D+ sur la noire ; image jamais utilisée tant qu'une photo réelle n'a pas tranché.
- **Bande des rubriques** (écran Résultats, `bandeRub`) : une carte par rubrique du projet ouvert ; elle lit `R` et `S`, sans refaire de calcul.
- **Démarrage** (`sw.js`) : la page enregistrée s'affiche tout de suite, sans jamais attendre le réseau ; la nouvelle version s'installe en arrière-plan et s'affiche à l'ouverture suivante, ou tout de suite avec « Mettre à jour maintenant ».
- **Icônes** : le nom contient l'empreinte MD5 du fichier (`icon-192.xxxxxxxx.png`). Une icône modifiée doit changer de nom (manifest, sw.js, pages), sinon Chrome garde l'ancienne sur les téléphones.

## Choix techniques de MUPGLOBAL (ne pas changer sans accord)

- **Un porte-fusible gPV (ou disjoncteur DC 2P) par string**, même sous 3 strings en parallèle, où la norme ne l'exige pas.
- Onduleur hybride à plusieurs MPPT intégrés : les strings sont répartis sur **toutes les entrées libres**, avec un circuit séparé par entrée (sectionneur 2P, parafoudre, câble).
- Réserve de vieillissement automatique des batteries : **×1,10 lithium, ×1,20 plomb** (décision du 25/12/2026).
- Protections DC : Ucpv ≥ 1,2 × Voc de la chaîne par temps froid.
- Prix du catalogue : **indicatifs**, modifiables par l'utilisateur.
- Normes affichées : CEI 60617, NF C 15-100, UTE C 15-712.
- **Normes appliquées** (`normesOf`, première partie de « Formules de calcul », reprise dans le dossier technique ; demande du propriétaire du 30/12/2026) : lit `R` et `S`, ne refait aucun calcul. Guide PV selon le fonctionnement : XP C 15-712-3 (hybride avec réseau), UTE C 15-712-2 (autonome). Ce que l'application ne peut pas savoir (calibre maximal du module, résistance de terre, longueurs non saisies) reste « à vérifier », jamais « conforme ». La méthode Victron n'est pas présentée comme une norme.

## Licences

- **Décision du propriétaire (26/12/2026) : les licences PC et téléphone sont vendues et comptées séparément.** Un nouvel ordinateur reçoit un code `PCxx-xxxx`, un téléphone jamais (`newCode`). Ne jamais changer un code déjà attribué : la clé du client ne marcherait plus.
- **Code partenaire** (décision du propriétaire du 29/12/2026, `LRQ.par`, lien `?code=JEAN01`) : facultatif, dans la première demande seulement ; il n'est jamais vérifié dans l'application (registre des factures, feuille « Partenaires » : 20 % de commission, un mois offert). Ne jamais publier la liste des partenaires ici.
- Le format des clés ne change pas ; le numéro s'affiche `PC-0001` sur tout ordinateur (`licNo`).

## Synchronisation entre appareils

- Code `SY…` dans index.html, base de données `sync/schema.sql` (projet Supabase réservé à MupSOLAR, jamais celui de la comptabilité).
- **Les projets sont chiffrés sur l'appareil** ; la clé ne doit jamais partir vers le serveur. Ne jamais ajouter d'envoi en clair.
- La révision et l'empreinte de chaque projet sont dans `store.items[id].r` et `.h`. Une rubrique qui crée un réglage vide à l'ouverture doit être ignorée dans `syStHash`, sinon de fausses copies « (autre appareil) » apparaissent.

## Centre d'aide

- **Décision du propriétaire : chaque vidéo explique sa rubrique en détail, case après case.** Toute case ajoutée ou modifiée dans l'application doit être ajoutée à la vidéo et à `AIDE_CH` (repères de « Aller directement à une case »).
- Format des vidéos : H.264 25 images/s, son AAC **44 100 Hz** (jamais 22 050 Hz : mauvaise vitesse de lecture sur certains téléphones), voix posée.
- **Trois langues** : vidéos françaises dans `aide/v/`, anglaises dans `aide/v/en/`, swahili dans `aide/v/sw/` (`AIDE_X.en`, `AIDE_X.sw` : vecteur, durée, taille, repères, image). Sans vidéo dans la langue choisie, la vidéo française est lue. Une case ajoutée doit l'être dans chaque langue.
- Voix : siwis en français (CC BY 4.0, crédit obligatoire), LJ Speech en anglais (domaine public), Chatterbox Multilingual en swahili (licence MIT, voix par défaut ; voix automatique choisie par le propriétaire le 25/12/2026). La voix Piper swahili « lanfrica » est interdite en usage commercial.
- Une vidéo refaite reçoit un **nouveau vecteur** dans `AIDE_IV` et une nouvelle `AIDE_V`.
- Une fiche et une vidéo par rubrique ; le manuel complet se lit dans l'application (`vAideMan`).
- **Manuel en trois langues** : français dans `AIDE` (et `AIDE_I`, `AIDE_CAP`), anglais et swahili dans `AIDE_T` (même nombre d'étapes et de conseils). Toute modification d'une fiche se fait dans les trois langues. Images : `aide/manuel/`, `aide/manuel/en/`, `aide/manuel/sw/`.
- **Décision du propriétaire : ni le manuel ni les vidéos ne doivent être téléchargeables.** Ne jamais remettre de `.mp4` ou de `.pdf` dans le dépôt. Vidéos : `aide/v/<rubrique>.dat` (AES-128-CTR, clé `AIDE_K`, vecteur `AIDE_IV`).

## Données du catalogue

- Toute nouvelle fiche ou correction se fait d'après la **fiche officielle du fabricant**, citée dans le commentaire du bloc et, si possible, dans `FICHE_OFF`.
- Vérifier en particulier la **tension PV max** (risque de destruction de l'onduleur), la plage MPPT, le nombre de MPPT et le courant par MPPT (ne pas le confondre avec le courant de charge).
- Après une correction de fiche, prévenir le propriétaire : les clients doivent rouvrir les projets qui utilisent ce matériel.

## Communication

- Le propriétaire travaille en français, sur téléphone : réponses courtes, sans jargon de code.
- Après chaque publication, lui proposer un court message à envoyer à ses clients.
