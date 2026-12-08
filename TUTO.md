# Studio de reporting – tuto (5 min)

## Lancer
**Windows** : double-clic sur `lancer.bat` (1er lancement = crée un environnement et installe pandas + openpyxl, ~1 min).
Ou en ligne de commande : `pip install -r requirements.txt` puis `python run.py`.
Le navigateur s'ouvre sur http://127.0.0.1:8765 (Ctrl+C pour arrêter). Rien n'est envoyé sur internet.

## Premier rapport
1. **Source de données** (panneau gauche) : « Importer Excel/CSV » ou choisis un fichier déjà listé (`exemple_conso.xlsx` fourni).
2. L'app détecte les **onglets / tableaux** (un tableau = bloc de lignes séparé par une ligne vide) et le **type de chaque colonne** (123 numérique, 📅 date, abc texte).
3. Barre du haut : **+ Graphique / + KPI / + Tableau / + Texte / + Image**.
4. Clique un bloc → réglages à droite (colonnes, séries, axe droit, couleurs, légende, formats, filtres, titres).
   Déplacer = poignée bleue en haut ; redimensionner = carré bleu en bas à droite ; `Suppr` = supprimer.
5. **Superposer** : dans un graphique, « + Série » → ex. barres kWh (axe gauche) + courbe m³ (axe droit).
6. **Tableau texte** : type « Texte libre » → clique dans les cellules (astreintes, synthèses, suivis).
7. **Enregistrer** = sauvegarde la config du client dans `configs/<client>.json` (réutilisable : menu « Client »).

## Nouveautés MAJ 1
- **Formats des colonnes** (panneau gauche) : détection auto (nombre, durée `0:30` / `1h30` → heures, %, date, mois en texte) et menu pour corriger ; mémorisé par client.
- **Chaque bloc a sa propre source** (haut du panneau droit) : changer la source du panneau gauche ne touche plus aux blocs existants.
- **Filtres** : cases à cocher avec les valeurs réelles de la colonne (texte), calendrier Du/Au (dates), min/max (nombres).
- **Étiquettes de données par série** : afficher ou non, taille, position, couleur.
- **Tri** : ordre chronologique dans les deux sens, A→Z / Z→A, par valeur.
- Toutes les colonnes sont proposées pour une série (celles du bon type en premier).

## Nouveautés MAJ 2 : le temps
**Barre du haut 📅** : choix de la période en permanence (mois précédent, trimestre, année, personnalisée avec calendrier, toutes les données). Détails : clique une zone vide de la page, panneau **Période du rapport**. Chaque bloc peut aussi avoir sa propre période (section « Période » du bloc).
- **Mois précédent (automatique)** : en novembre, tout affiche octobre, sans rien toucher. Autres modes : mois en cours, trimestre précédent, année précédente, personnalisée, aucune.
- **Date de référence** : aujourd'hui par défaut ; coche « Figer » pour refaire un ancien rapport. L'export HTML fige la date.
- **Cumul** : du 1er janvier de l'année N (N = année de fin de période) ; début modifiable.
- **Filtres de la page** : une colonne filtrée (ex. Etat) s'applique à tous les blocs qui l'ont.
- **Par bloc** (section « Période ») : période de la page / cumul / toutes les données, et colonne de date utilisée.
- **N-1 / N-2 par série** (graphiques avec date en X) : « vs N-1 », style au choix (courbe pointillée ou barres claires). **Cumuler** : cumul courant. **KPI** : « Comparer à N-1 » affiche la valeur N-1 et la variation en %.
- **Suggestions** (panneau page) : propose le cumul et le N-1 pour les graphiques à axe date ; bouton « 💡 Ajouter le graphique de cumul + N-1 » dans un graphique.
- **Jetons de texte** : `{{mois}}`, `{{periode}}`, `{{annee}}`, `{{cumul}}`, `{{client}}` dans titres et zones de texte, remplacés en Aperçu et à l'export.
- Les configs enregistrées avant la MAJ 2 restent sans période (toutes les données) tant que tu n'en choisis pas une.

## Formats de date
Graphique avec date en X et tableaux : menus « Format des mois » (`janvier 2025` par défaut, `janv. 25`, `01/2025`, `janv.`) et « Format des jours » (`15/01/2026`, `15 janv.`, `15/01`). Lecture d'une date du fichier : « Formats des colonnes » (panneau gauche).

## Import : si tu ne vois pas tes tableaux
- Le fichier apparaît dans la liste dès l'import ; un message rouge explique toute erreur (fichier illisible, module manquant…), et « Aucun tableau détecté » donne le détail feuille par feuille.
- Un tableau = une ligne d'en-têtes + au moins une ligne de données. Les lignes de titre au-dessus des en-têtes sont ignorées.
- Formats lus : `.xlsx`, `.xlsm`, `.xls`, `.csv` (séparateur `;` `,` ou tab, accents, lignes irrégulières).
- `lancer.bat` réinstalle les modules manquants à chaque lancement (xlrd pour les `.xls`).

## Exporter
| Besoin | Bouton |
|---|---|
| PDF (16:9, 1 page = 1 diapo) | **Export PDF** → destination « Enregistrer au format PDF », marges « Aucune », cocher « Graphiques d'arrière-plan » |
| HTML autonome (données + graphiques dans 1 fichier, à envoyer) | **Export HTML** |

## SharePoint
- **Fichiers** : synchronise la bibliothèque avec OneDrive (« Synchroniser »), puis ajoute le dossier local dans `settings.json` :
  `{"folders": ["C:/Users/toi/SE3M/Documents partagés/Rapports"]}` → les fichiers apparaissent dans la liste (bouton ↻).
- **Listes SharePoint** : dans la liste → « Exporter » → CSV/Excel, puis « Importer » dans l'app (ou dépose le fichier dans le dossier synchronisé).
- Accès direct API (Microsoft Graph) : non inclus, il demande une inscription d'appli Azure par l'IT ; à décider plus tard.
- Aucun mot de passe n'est stocké nulle part.

## Arborescence
```
run.py  lancer.bat  settings.json  requirements.txt
server/  app.py (API locale)  sources.py (lecture + détection)
web/     index.html  app.js (éditeur)  render.js (rendu partagé)  style.css  vendor/echarts.min.js
configs/ une config JSON par client      data/ fichiers importés
```

## MAJ 3
- **Noms des tableaux** : nom du tableau Excel natif (✔), sinon titre au-dessus, sinon nom de l'onglet. Les blocs de synthèse / colonnes calculées sont classés en dernier (▫ « zone secondaire / calculée »).
- **Tableaux Excel natifs prioritaires** : plage exacte du tableau (ex. A:G).
- **Ligne des en-têtes** : panneau de gauche, champ « Ligne des en-têtes » (n° de ligne Excel) ; « Auto » revient à la détection. Une ligne invalide est refusée avec un message.
- **En-têtes vides** : nommés d'après la cellule voisine / au-dessus (plus de « Col1 »).
- **Colonnes d'un tableau** : cocher, glisser ⠿ (panneau droit) ou glisser les en-têtes directement sur la page ; ↑↓ en secours ; renommer dans le champ texte.
- **Date et heure** : regroupement (heure, jour, jour de la semaine, semaine, mois, trimestre, année) et format d'affichage (date, date+heure, heure seule, jour, semaine, trimestre, mois, année…) pour graphiques et tableaux.
- **Détection des types** : une colonne est une date (ou nombre, durée, %) si la majorité (> 50 %) des cellules non vides le sont ; les vides sont ignorés.

## MAJ 4
- **Choix des colonnes d'un tableau** : bug corrigé (la liste se met à jour à chaque case cochée).
- **Copier-coller d'une carte** : clic sur la carte, Ctrl+C puis Ctrl+V (fonctionne aussi sur une autre page).
- **Pourcentages** : agrégat « % de lignes = une valeur » (KPI et séries de graphique). Le KPI propose des boutons « % Clôturée », « % En cours »… pour la colonne d'état/statut. Respecte période et filtres.
- **Couleurs automatiques** (KPI, graphiques, tableaux) : section « Couleurs automatiques (seuils) », règles < ≤ > ≥ entre, la 1re qui correspond gagne ; bouton « Modèle rouge / orange / vert » (< 80 rouge, 80–90 orange, > 90 vert). Tableaux : colonne concernée au choix.

## MAJ 5
- **Libellés de l'axe X** : tous affichés, inclinés à 45° automatiquement au-delà de 6 catégories (rotation réglable, vide = auto).
- **Surbrillance croisée** (comme Power BI) : clic sur une barre/point/part d'un graphique → les autres blocs de la **même source** passent sur la sélection (KPI recalculés, graphiques superposés, lignes de tableau non concernées estompées). Re-clic, clic dans le vide ou Échap pour annuler. Cliquable aussi dans le HTML exporté ; le PDF s'imprime à l'état normal.
- **Nouvelle page** : elle arrive avec sa zone de titre « Titre de la page » : tu cliques et tu saisis.
- **Format par colonne** (tableaux) : petit menu à côté de chaque colonne (date/heure ou nombre). Nouveaux formats : date + heure + secondes, 12 h AM/PM, 14h30 ; durées « 1 h 30 », « 1:30 », minutes.
- **KPI %** : bouton fixe « % d'une valeur… » + panneau de droite reconstruit sans doublon (anti-panneau périmé).

## Envoi des exports NouvelAtrium vers SharePoint (outils/gmao_vers_sharepoint.py)

1. Une seule fois (Azure > app Gsite-SE3M > Authentification > Paramètres avancés) : « Autoriser les flux clients publics » = **Oui**, puis Enregistrer.
2. Dépose les exports .xlsx de NouvelAtrium dans `exports_gmao/` (DI = hotline_request_report, entretiens planifiés = gmai_report ; le type est reconnu tout seul).
3. Double-clic sur `envoyer_gmao.bat` (ou `envoyer_gmao.bat --essai` pour voir le bilan sans rien écrire).
4. Première fois : le script affiche un code et une adresse (microsoft.com/devicelogin) : connecte-toi avec ton compte pro. Le jeton est gardé dans `outils/.token_cache.json` (personnel : ne pas partager ni zipper).
5. Le script crée les listes GS_Gmao_Prev / GS_Gmao_Corr si absentes (après confirmation), ajoute les nouvelles lignes, met à jour les lignes modifiées (clé = id), ne supprime jamais rien. Les fichiers traités partent dans `exports_gmao/traites/`.
- Si la connexion est bloquée par la sécurité de l'entreprise : plan B Power Automate.

## MAJ 8 – Site du rapport
Panneau de droite (aucun bloc sélectionné) > « Site du rapport » : la colonne « Ensemble immobilier » est proposée automatiquement ; coche le ou les sites (identifiés par leur code bâtiment, ex. 9516). Le filtre s'applique à tous les blocs qui ont cette colonne, est sauvegardé dans la config du client, et l'export HTML ne contient que les lignes du site. Rien de coché = toutes les données.

## MAJ 6
- **Annuler / rétablir** : boutons ↶ ↷ en haut, ou Ctrl+Z / Ctrl+Y (50 étapes, hors saisie dans un champ de texte, où Ctrl+Z reste celui du navigateur).
- **Étiquettes de données** : pour chaque série, champs « Unité de l'étiquette » (ex. h, €, % ; « - » = aucune) et « Format ».
- **Libellés de l'axe X** : coupés à 18 caractères avec « … » (nom complet dans l'infobulle). Réglable par graphique : « Longueur max libellés X » (0 = pas de coupe).

## MAJ 7 – SharePoint dans le studio
**Connexion** : bouton « 🔌 SharePoint » en haut à droite → code à saisir sur microsoft.com/devicelogin (même connexion que le script, jeton partagé `outils/.token_cache.json`). Hors connexion, le studio marche en local (tu es admin, commentaires dans `commentaires_locaux.json`).

**Rôles** (liste GS_Users : Title = e-mail, Role = admin / user) : connecté + « admin » = tout ; connecté mais absent de GS_Users ou Role ≠ admin = **lecture + commentaires** (mode aperçu forcé, pas d'édition, pas d'enregistrement de config ; le serveur refuse aussi la sauvegarde).

**Listes SharePoint comme sources** (admin) : panneau gauche > SharePoint > choisir une liste > « ⬇ Charger la liste ». Elle est copiée dans `data/SharePoint/<liste>.xlsx` (colonnes remises aux noms de l'export NouvelAtrium pour GS_Gmao_*) et devient la source. « ↻ Rafraîchir » la relit. Puis « Site du rapport » pour ne garder que le site voulu.

**Configs partagées** : « Enregistrer » enregistre en local ET dans la liste **GS_StudioConfigs** (colonnes : Title, Json [plusieurs lignes], DateMaj [texte], Auteur [texte] ; la config est compressée). À la connexion et via « ↻ Configs », les configs de SharePoint sont récupérées. Non-admin : à régler dans SharePoint (GS_StudioConfigs en lecture seule pour les non-admins).

**Commentaires** : bouton « + Commentaire » (zone Valider / Modifier). Stockés par rapport + site + période dans **GS_StudioComments** (colonnes : Title, Rapport, Periode, Bloc, Texte [plusieurs lignes], Auteur, Valide [Oui/Non], DateMaj [texte]), visibles de tous. Les PDF/HTML exportés contiennent le texte figé. Les utilisateurs qui commentent doivent avoir le droit de modifier GS_StudioComments.

## Rapport de départ par site
Panneau gauche > SharePoint > « Créer un rapport pour un site » : liste des sites présents dans GS_Gmao_Prev et GS_Gmao_Corr (avec le nombre de lignes de chaque liste). « Créer le rapport » charge les 2 listes, crée une config au nom du site (filtre de site déjà réglé) avec 2 pages : tableau de bord (DI du mois, % d'O.E.P. terminées avec couleurs, états des DI et des O.E.P., zone commentaire) et détail (tableaux DI du mois et O.E.P. réalisées du mois). À ajuster puis « Enregistrer ».

## Envoi GMAO avec interface (barre de progression)
Double-clic sur `envoyer_gmao.bat` : la page « Envoi des exports NouvelAtrium » s'ouvre (aussi via le bouton « 📤 Envoi GMAO » du studio).
1. « Se connecter à SharePoint » si besoin (code à saisir une fois).
2. **Glisse** tes exports .xlsx dans le cadre, ou clique pour **parcourir** (plusieurs fichiers possibles).
3. Chaque fichier affiche son type reconnu, la liste cible et le bilan : nombre de lignes, nouvelles, modifiées, identiques (rien n'est écrit à ce stade).
4. Bouton « Envoyer … » : barre de progression en direct. En cas de limitation SharePoint, les lignes refusées sont renvoyées automatiquement. Le fichier envoyé est rangé dans `exports_gmao/traites/`.
La version console reste disponible : `envoyer_gmao_console.bat` (options `--essai`, `--oui`). Réservé aux administrateurs (GS_Users).

## MAJ 9
- **+ Dates rapport** (barre du haut) : bloc qui affiche la période du rapport (réglée dans la barre du haut), au choix : « 01/11/2026 → 30/11/2026 », « novembre 2026 », les deux, ou le cumul. Libellé, taille, alignement, couleurs réglables ; figé dans les exports PDF / HTML.
- **Ordre des pages** : boutons ↑ ↓ à gauche de « Page n » ; Ctrl+Z annule.
- **Retour arrière (⌫)** supprime le visuel sélectionné, comme Suppr (inactif pendant la saisie dans un champ ou une zone de texte).
- **Coller des images** : Ctrl+V d'une image du presse-papiers (capture d'écran, logo copié…) crée un bloc Image sur la page active ; on peut aussi glisser une image sur la page. Ctrl+C / Ctrl+V d'un bloc fonctionne toujours.
- **Habillage SE3M** : logo, couleurs (vert, rouge, gris du logo), boutons et panneaux revus ; les couleurs des graphiques ne changent pas.

## Plannings dans les rapports (07/12/2026)
- Boutons **+ Planning** (présence, liste GS_Planning : mois de la période du rapport) et **+ Planning SST** (liste GS_PlanningSst : semaines P/F/R ; au choix depuis le début de cumul, toute l'année ou la période).
- Le site est pris automatiquement via le code bâtiment du rapport (comme le filtre de site) ; sinon choix dans le panneau de droite. « Recharger depuis SharePoint » rafraîchit les données.
- Même rendu et mêmes couleurs que GSite ; redimensionnable comme les autres blocs ; présent dans le PDF et l'export HTML (données figées dans le fichier).
- Un bloc se déplace maintenant en le saisissant n'importe où (pas seulement par l'onglet) ; un simple clic reste un clic, et un bloc de texte déjà sélectionné reste éditable.

## Devis (GS_Devis)
Le script/l'interface d'envoi reconnaît l'export Sellsy « export_saleestimates » (colonnes Id document + Montant HT) et l'envoie dans la liste **GS_Devis** (clé = Id document, mise à jour si le statut change, jamais de suppression). Les colonnes de la liste sont retrouvées par leur nom affiché (en-têtes de l'export) : une liste créée par import Excel convient. Colonne « Objet » : type **Plusieurs lignes de texte** (jusqu'à 577 caractères).

## Repères d'alignement, pied de page, tampon (07/12/2026)
- **Repères** : en déplaçant un bloc, des traits pointillés apparaissent et le bloc s'aimante (8 px) au centre de la page (trait vert épais), aux marges, aux bords et aux bords/centres des autres blocs. Maintiens **Alt** pour désactiver l'aimantation.
- **Pied de page SE3M** : case à cocher dans la barre du haut ; logo + client + période + « Page n / N » en bas de chaque page, dans l'éditeur, le PDF et l'export HTML.
- **Tampon logo** : `tampon_se3m.bat` (glisser des PDF/images dessus) ou `python outils/tampon_se3m.py fichier.pdf photo.jpg --coin hd|hg|bd|bg --taille 12 --opacite 100`. Crée `nom_SE3M.pdf/.jpg` à côté, l'original n'est jamais modifié.

## Mode réseau (autre PC sur le même wifi/réseau)
Sur le PC qui héberge : double-clic sur `lancer_reseau.bat` (ouvre le port 8765 du pare-feu, réseau privé, une fois, avec accord admin Windows). Il affiche l'adresse à donner (`http://192.168.x.x:8765`). Les autres PC ouvrent cette adresse dans leur navigateur : **lecture seule** (rapports enregistrés, rien ne peut être modifié, envoi GMAO et SharePoint bloqués). Le studio tourne avec la connexion SharePoint du PC hôte. L'édition reste sur le PC hôte. Si le pare-feu de l'entreprise bloque, voir l'IT.

## Version web (GitHub Pages)
- `python outils/build_web.py` construit `docs/` : le même studio, sans serveur Python. Connexion Microsoft dans le navigateur (MSAL), lecture/écriture des listes SharePoint via Graph, import Excel/CSV simple (SheetJS). Rôles par compte (GS_Users), configs dans GS_StudioConfigs, commentaires dans GS_StudioComments.
- À faire une fois dans Azure (app Gsite-SE3M → Authentification → plateforme **Application monopage**) : ajouter l'URI de redirection `https://<compte>.github.io/<depot>/` (avec le « / » final).
- Pas dans la version web : envoi GMAO (reste sur PC), détection avancée de plusieurs tableaux par feuille Excel (utiliser la version PC pour ces fichiers).

## Importer un ancien historique dans GS_Entries (08/12/2026)
Bouton **📥 Historique** (PC et version web). Remplace l'outil « Fusion historique ».
1. Choisis le fichier (.xlsx, .xls, .csv) : faits marquants, astreintes, sous-traitants, historique fusionné ou export GSite. Feuille et ligne d'en-têtes détectées (modifiables).
2. Vérifie les correspondances colonne du fichier → champ GS_Entries (pré-remplies), le type et le client par défaut. Mémorisé pour les fichiers qui ont les mêmes colonnes.
3. Fais correspondre les clients inconnus de GS_Clients (sinon invisibles dans GSite) et les types non reconnus.
4. « Comparer avec SharePoint » : lignes déjà présentes et doublons ignorés, lignes sans date début rejetées (n° de ligne Excel affiché).
5. « Télécharger le CSV » pour contrôler, puis « Ajouter N lignes » (admins seulement). Ajout seulement, rien n'est modifié ni supprimé ; un réimport ne crée pas de doublon (Title = hist_…).
Après un import : les utilisateurs de GSite doivent recharger la page avant de saisir (GSite réécrit la liste depuis ce qu'il a en mémoire).
