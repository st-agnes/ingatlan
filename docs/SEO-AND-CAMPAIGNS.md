# Publikus oldalak, keresők és kampányok

## Kipróbálás a tesztoldalon

A szokásos merge és Google Cloud tesztdeploy után:

- Eladói kampányoldal: `/eladoknak/`.
- Otthonkeresői kampányoldal: `/otthonkeresoknek/`.
- Ingatlanadatlap: `/ingatlan/property-…`.
- Keresési adatlap: `/kereses/search-…`.

A régi `#listing/…` linkek is működnek. A kampányoldalak gombjai a megfelelő több lépéses űrlapot indítják; a már működő piszkozat–regisztráció–mentés folyamat megmarad. A keresési kampány nem választ ki önkényesen helyszínt vagy ingatlantípust.

## Mi akadályozza meg a dev indexelését?

A dev Hosting minden válasza `X-Robots-Tag: noindex, nofollow` fejlécet kap. Az előállított kezdőoldal és mindkét kampányoldal HTML-jében is szerepel a tiltás; a backend a publikus adatlapok és az API válaszait szintén tiltja. A deploy végső ellenőrzése már a ténylegesen kitelepített kezdőoldal tiltó fejlécét is számon kéri.

A dev `/sitemap.xml` és `/sitemaps/…` végpontjai 404-et adnak, XML-lekérdezés és teszthirdetések felsorolása nélkül. A `robots.txt` nem hirdet sitemapet, és az API bejárását tiltja. A publikus HTML olvasását szándékosan nem tiltja `Disallow: /`: a robotnak el kell tudnia olvasni a `noindex` utasítást. Ez indexelési szabály, nem hozzáférés-védelem. A robotok teljes kizárásához hitelesítési védelem kellene.

## Mi készül a keresőknek?

A publikus hirdetési útvonalakon már az első HTTP-válasz tartalmazza a megjeleníthető hirdetést, címet, leírást és képeket. Minden adatlap saját HTML-címet és leírást, Open Graph/Twitter metaadatokat, valamint biztonságos WebPage JSON-LD-t kap. Meglévő és archivált adatlap nem ugyanazzal a 200-as alkalmazásvázzal válaszol: az archivált vagy nem létező hirdetés valódi 404.

A HTML és a publikus JSON API ugyanazt az engedélyezőlistás adatprojekciót használja. Rejtett közterület, házszám, koordináta, telefonszám, vezetéknév vagy a kereső privát maximum ára nem kerülhet a HTML-be, metaadatokba vagy strukturált adatokba. A dinamikus hirdetési HTML `no-store`; az új adatvédelmi beállítás és az archiválás a következő olvasáskor érvényes.

Az éles sitemap szerkezete:

```text
/sitemap.xml
  /sitemaps/static.xml
  /sitemaps/properties-1.xml
  /sitemaps/properties-2.xml
  /sitemaps/searches-1.xml
  …
```

Egy rész legfeljebb 10 000 publikus címet tartalmaz. Az adatbázis csak a szükséges kulcsokat adja vissza, SQL-szintű számlálással és korlátozott lapozással; nincsen teljes hirdetés-/geometria-betöltés. A kiszolgáló ötperces, egyidejű kéréseket összevonó, legfeljebb 32 bejegyzéses/kb. 16 MiB szöveges cache-t használ. Az XML-eknél további 50 000 URL/50 MiB protokollkorlát van. Megbízható módosítási idő hiányában nem állítunk elő hamis `lastmod` értéket.

A sitemap csak külön robotkérésre készül vagy olvasódik; az alkalmazás nem tölti le oldalbetöltéskor. Egy új vagy archivált hirdetés listabeli változása néhány perc késéssel jelenhet meg, az archivált adatlap ettől függetlenül azonnal 404. A statikus kampányoldalakat és metaadataikat a telepítés állítja elő közös forrásból, nem a böngészőnek kell felépítenie őket.

## Éles aktiválás később

Ez a változtatás nem hoz létre éles Cloud-erőforrást vagy domaint. Az indexelés alapból mindenhol kikapcsolt. A későbbi éles telepítésnek együtt kell beállítania:

1. Backend: `Deployment__Environment=production`, `Seo__IndexingEnabled=true`, `Seo__PublicOrigin=https://A-VEGLEGES-DOMAIN`.
2. A végleges HTTPS-origin használatát a statikus oldalak generálásánál is. A `scripts/public-pages.mjs` `publicPages(template, {environment:'production', indexingEnabled:true, publicOrigin})` ugyanarra a domainre készíti a canonical/OG URL-eket és a `robots.txt` sitemap-hivatkozását.
3. Az éles Hosting külön konfigurációjában az indexelési tiltás eltávolítását kizárólag a publikus oldalakról. A dev `hostingConfig` és `prepareSite` szándékosan csak teszt-erőforrásokat fogad el és továbbra is tilt. Minden dinamikus SEO/API-útvonal maradjon egy közös, verzióhoz rögzített Run-rewrite-ban, mert több azonos szolgáltatásra mutató pinned rewrite egymással versenyezhet.
4. A `/sitemap.xml` egyszeri beküldését a Google Search Console-ba és a Bing Webmaster Toolsba.

Hiányzó domain, szolgáltatói cím (`web.app`, `run.app`, `firebaseapp.com`) vagy teszt-domain nem engedélyezheti az éles indexelést. A canonical URL-ek sosem a kérés szabadon megadható Host fejlécéből készülnek. A belső és személyes API-válaszok élesben is `noindex` jelölésűek.

## Hogyan használhatók Google Adsben?

A két oldal kampány landing page, azaz célzott érkezőoldal. Kezdésnek külön Google Ads keresési kampány készülhet eladóknak és keresőknek. Mindkettőnek saját hirdetésszövege, releváns kulcsszavai, földrajzi célzása, napi költségkerete és végső URL-je lehet. A hirdetésre kattintó látogató a neki szóló előnyöket és egy közvetlenül indítható folyamatot lát.

Az organikus Google-megjelenéshez nem kell Ads-költés. A fizetett keresési kampánynál jellemzően a kattintásokért fizetünk; a tényleges ár licittől, versenytől és minőségtől függ. A költést és az eredményeket külön kell figyelni.

Érdemes később konverzióként mérni a sikeres regisztrációt és az adatlap tényleges létrehozását, nem pusztán a gombnyomást. A mérőkód, hozzájárulás-kezelés és Google Ads-konverziók beállítása külön munka. Ez a PR nem indít hirdetést, nem állít be költségkeretet és nem tölt be Ads/Analytics követőkódot. A kampány URL-jei kaphatnak UTM-paramétereket; az alkalmazás a kampányoldalról továbblépéskor ezeket nem törli le.
