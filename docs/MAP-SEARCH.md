# Térképes helyszínválasztás

A főoldalon csak a szöveges helyszínkereső jelenik meg. Mellette a **Térkép** gomb a külön `#map-search` oldalra visz: itt a kereső, a kiválasztott helyszínek és a térkép tölti ki a felületet. A két oldal ugyanazt a helyszínválasztást őrzi, a visszalépés nem veszít el adatot. A Keresés gomb innen is a szokásos keresési piszkozatot indítja; a kezdőoldali választás a sikeres átadáskor kiürül.

A térkép és a keresési igények hatlépéses űrlapja OpenFreeMap-alaptérképet használ a helyben tárolt MapLibre megjelenítővel. Mobilon a térkép a szöveges választó alatt, tablettől a választó mellett jelenik meg. A kereshető települések, budapesti kerületek és városrészek neveire kattintva vagy koppintva ugyanazokat a kanonikus helyszínazonosítókat választjuk ki, mint a szöveges keresővel. A főoldal önmagában nem tölt be térképmegjelenítőt, workert vagy térképszolgáltatói adatot.

Alapállapotban helynevek és az alaptérkép látszanak. A választható nevek mellett állandó kis **+** jel mutatja a kattinthatóságot. Ez a kijelölt és nem kijelölt állapotban is megmarad: a váltás továbbra is csak a színt változtatja, a szövegdoboz méretét és helyét nem. Csak a **kiválasztott** helyek körvonala jelenik meg, kitöltés nélkül. A kiválasztott név kiemelést kap. Újabb kattintás a névre kiveszi a helyet a keresésből, és eltünteti a körvonalát. Az üres területre kattintás nem jelöl ki egy esetlegesen ott fekvő, átfedő poligont.

A szöveges találat kiválasztása a településre, kerületre, utcára vagy városrészre nagyít. Térképes városrészválasztáskor az adott teljes város vagy az őt tartalmazó, korábban kijelölt nagyobb terület helyett a kisebb terület kerül a keresésbe. A többi választás és az 50-es helyszínkorlát megmarad. A térkép nem nyitja fel a telefon billentyűzetét.

A gyors ismételt koppintás a kijelölést váltja, nem nagyítja vagy mozgatja közben a térképet. A nagyítás gombokkal, egérgörgővel és két ujjal érhető el. A feliratok körül biztosított kis érintési ráhagyás segíti a mobilos választást. Több közeli felirat esetén egyértelmű, állandó sorrend dönt; nincs utólagos választóablak. Külön láthatóhelynév-lista nincs; billentyűzettel a szöveges helyszínválasztó használható.

A kiválasztott helyek kisebb címkéken jelennek meg. Mobilon az összesítés legfeljebb egy sor magas; a további helyek számát jelző gombbal a teljes lista külön megnyitható, és bármelyik hely eltávolítható. A lista bővülése nem tolja lefelé a térképet. Nagyobb képernyőn a címkék a szöveges kereső alatti oszlopban több sorba rendeződhetnek.

A távoli nézet túlnyúlhat Magyarországon, hogy egy széles képernyő széle ne tolja el a kiválasztott települést a középpontból. A nagyítás mindig a választott hely körül történik. A térképes keresés nem kér helyhozzáférést, nem végez címgeokódolást, és nem továbbít vagy jelenít meg ingatlan-koordinátákat.

## Cím nélküli telek helyének megadása

Az eladói űrlap „A teleknek nincs címe” gombja külön, `#property-location-map` oldalt nyit. Itt egy jelölővel adható meg a telek helye, keresőmező nélkül. A háttérben az eredeti űrlap ugyanazokkal a mezőkkel, az aktuális lépéssel és a kiválasztott képekkel marad meg; a térkép nem popup.

A Vissza gomb és a böngésző visszalépése elveti a még meg nem erősített pontválasztást. Csak a „Helyszín mentése” írja át az űrlap pontját és vált cím nélküli módra. A böngésző Előre gombja az adott oldallátogatás előnézetét visszahozhatja, amíg ugyanaz az űrlap és munkamenet érvényes. Település-, ingatlantípus-, piszkozat- vagy fiókváltás után a régi térkép nem alkalmazhat pontot. Az űrlap végleges mentésekor továbbra is az API ellenőrzi a pont és a kiválasztott település egyezését; a koordináta nem kerül nyilvános hirdetésadatba.

## Helynevek és keresési határok

A kereshető helyneveket az alkalmazás saját katalógusa rajzolja a vektoros alaptérkép fölé. Ez 3155 település, 23 budapesti kerület és mind a 4308 összegyűjtött városrész azonosítóját megőrzi. A szöveges és térképes választás között nincs bizonytalan, kattintásonként végzett névegyeztetés.

A feliratpontokat előre készítjük el. Ahol a rögzített OSM-helynév megfeleltethető a városrésznek és a pontja az eredeti és az egyszerűsített poligonon belül is van, azt használjuk. Másutt geometriailag a terület belsejébe eső megjelenítési pontot képzünk. A budapesti kerület és az azonos területet leíró városrész felirata közös határra hivatkozhat; ugyanaz a hely nem kap egymásra írt kettős feliratot.

A nevek elhelyezése a rögzített földrajzi ponthoz és az előre kiválasztott szöveghorgonyhoz kötött. A megjelenítő nem keres másik szabad pozíciót a feliratnak. Kijelöléskor csak a színe és kiemelése változik, a szöveg mérete, helye és ütközési sorrendje nem. Az azonos pontra eső település és városrész neve külön, állandó oldalon helyezkedik el. Nagyításkor a térkép vetülete természetesen változik, de a név nem vándorol a hely földrajzi pontjához képest.

A magyarországi település- és városrésznevek alaptérképi feliratai helyett ezeket a saját, kanonikus neveket jelenítjük meg. Az utcák, utak és a többi háttértérképi elem továbbra is az OpenFreeMap rétegeiből származik. A Magyarországon kívüli alaptérképi helynevek megmaradnak. A Hungary országfeliratot a magyarországi országcímke elrejtésével szűrjük ki.

A megjelenítési méret alapja az eredeti poligon összes csúcsát befoglaló legkisebb kör. Ezt a build a térkép Web Mercator-vetületében számítja ki. A nyilvántartott diameterAtZoom0 értékből a képernyőn látható átmérő CSS-pixelben: diameterAtZoom0 × 2^zoom. A települések legalább 40, a városrészek és kerületek legalább 110 pixel átmérőnél válhatnak láthatóvá; 1800 pixel fölött a nagy terület neve átadja a helyét a kisebbeknek. A tényleges tartomány az átfedések miatt később is kezdődhet. Egy elfogadott tartomány legalább két teljes zoomszint hosszú, fél zoomszintre igazított, balról zárt és jobbról nyílt. A kis területek eléréséhez a térkép 20,5-es zoomig közelíthető.

Az állapotüzenet és az újrapróbálás gomb a térkép fölött jelenik meg, és nem vesz el helyet a rajzfelületből. A térképnek egyetlen alkalmazásoldali méretezési útja van: az értesítéseket képkockánként összevonjuk, és csak tényleges szélesség-, magasság- vagy pixelsűrűség-változáskor méretezzük újra a megjelenítőt. Így a széleken megjelenő vagy eltűnő nevek nem indíthatnak önmagukat fenntartó méretezési ciklust.

A térkép display-only geometriát használ. Az ingatlanok valódi városrésztagságát továbbra is a teljes felbontású MySQL-geometriák és a meglévő térbeli/tagsági indexek döntik el. Az eladói pontos cím és a szerveroldali Google-geokódolás működése változatlan.

## Adatok és betöltés

- A `dist/data/map/labels.json` pontokat, neveket, kanonikus azonosítókat, a rögzített források hashét és a kiválasztható határok hivatkozásait tartalmazza. Az országos feliratpontok betöltése nem tölti le az ország összes városrész-poligonját.
- Az eredeti, 617 tartalomazonosított `city-…json` fájlban lévő 4308 megjelenítési poligon, a bounds-only `index.json` és a külön `hierarchy.json` változatlan forrásadatokra támaszkodik. A teljes keresési geometriát tartalmazó backendcsomag továbbra sem kerül a Hostingra.
- A `town-…json` fájlok a kiválasztott települések egyszerűsített körvonalait adják. Ezek csak akkor kellenek, amikor az adott település ki van jelölve. A városrészek határait szintén csak a kijelölt helyek körvonalához töltjük le, nem a feliratok megjelenítéséhez.
- A kiválasztott helyek körvonalai továbbra is csak igény szerint töltődnek; az egyidejű lekérések, a települési cache és a késői válaszok elleni védelem változatlan. A 7486 névpont egyszer kerül a megjelenítő stabil pontforrásába (legfeljebb 10000 engedélyezett pont). A pontforrás nem jelenti azt, hogy az összes felirat megjelenik: a szűrő csak az aktuális előre számított minZoom≤zoom<maxZoom tartományba esőket engedi. Pan-eléskor sem a pontforrás, sem a szűrő, sem a betűméret vagy az elhelyezés nem változik. A szélen belépő neveket a nagyobb csempepuffer kezeli.
- Az átfedések ritkítását a build végzi a teljes nyilvántartáson, a viewporttól függetlenül. Rögzített prioritás és méret szerinti sorrendben, a Noto Sans 14 pixeles méretei, a pluszjel, sortörés, eltolás, kontúr és térköz figyelembevételével oszt tartományokat. Az ütközést az egész félzoom-kohorton ellenőrzi, nem csak annak végpontjain. Egy névnek egyetlen összefüggő tartománya és egyetlen rögzített szöveghorgonya van; a horgony a földrajzi pont fölé, alá vagy mellé helyezheti a szöveget. A földrajzi pont nem mozdul. Ezért a megjelenítő saját viewportfüggő ütközéskezelése kikapcsolva marad; a ritkításról már a build döntött. A térkép észak felé néz, dőlése és forgatása tiltott, így a számított képernyőbeli elrendezés érvényes marad.
- Minden kanonikus azonosító megmarad. A megfelelő mérettartományú nevek nem veszhetnek el pusztán a szigorú átfedéskerülés miatt: ha nincs két zoomszint hosszú tiszta tartományuk, a build a legkevesebb ütközéssel járó, állandó elrendezést választja számukra, az auditban külön megjelölve. Ez csak a maradék nevekre vonatkozik. A még a legnagyobb nagyításnál is túl kicsi területeket a visibilityAudit külön nyilvántartja; a szöveges keresésben ezek is választhatók. Kijelölés nem kényszeríti a feliratot a mérettartományán kívülre. A keresési választás, a chip és a kiválasztott körvonal megmarad akkor is, ha a név az adott nagyításnál rejtett.
- A köradat, a tartományok és a horgonyok a generált labels.json fájlba kerülnek. Nincs új MySQL-oszlop, futás közbeni körszámítás vagy geometriai ütközésvizsgálat. A scripts/map-label-visibility.py és a rögzített betűméret-adatok állítják elő ezt a megjelenítési metaadatot; az eredeti keresési poligonok és a tartalmazási hierarchia nem módosulnak.
- A térkép az űrlapoktól függetlenül töltődik be. Hiba vagy WebGL2-t nem támogató böngésző esetén a szöveges kereső működőképes marad. Újrapróbálás külön gombbal indítható; a hibás térkép nem tartja fogva a navigációt.

## Előállítás és ellenőrzés

A byte-azonos generáláshoz GEOS 3.13.1 szükséges. A CI ezt a rögzített Shapely 2.1.2 bináris csomagból tölti be, elkülönített buildkönyvtárból; a Shapely Python API-ját és függőségeit nem használja. Saját telepítésű azonos GEOS-verzió is megfelelő. Az OTTHONRA_MAP_GEOS_LIBRARY környezeti változóban az előre telepített libgeos_c-fájl abszolút útvonala adható meg. Ez csak a térképadatok fejlesztői előállításához és ellenőrzéséhez kell.

Rögzített források:

- `data/neighborhoods/search-areas.geojson.gz`: a 4308 keresési terület.
- `data/neighborhoods/sources/country-osm/municipalities.geojson.gz`: településhatárok.
- `data/neighborhoods/sources/country-osm/named-nodes.geojson.gz`: a rendelkezésre álló OSM-helynévpontok.

A generátor nem módosítja a keresési poligonokat vagy a backend adatait. GEOS-szal egyszerűsíti a képernyőre szánt határokat, megtartva a különálló részeket és lyukakat, és előállítja a feliratpontokat.

```sh
python3 scripts/build-neighborhood-map.py
python3 scripts/build-neighborhood-map.py --check
node tests/neighborhood-map-data.test.mjs
node tests/neighborhood-map.test.mjs
node tests/gcp-deployment.test.mjs
```

A generáláshoz `libgeos_c` 3.10 vagy újabb szükséges (Ubuntu 24.04: `libgeos-c1t64`). A Node-adatteszt ellenőrzi a kanonikus azonosítókat, a forráshasheket, a feliratok és határok hivatkozásait, a geometriák épségét és a tartalomazonosított fájlneveket. A telepítő minden hivatkozott fájlt és a hozzájuk tartozó verziókat ellenőrzi, mielőtt lecserélné a korábbi Hosting-állományokat. A Chromium-tesztek helyi hálózati adatokkal ellenőrzik a valódi megjelenítőt asztali, tablet- és mobilméretben.

## Térképszolgáltató és licencek

A MapLibre GL JS 6.19.0 modulja, workerje, CSS-e és licence a `dist/vendor/maplibre/` könyvtárból töltődik. A `provenance.json` megőrzi az npm-kiadás SRI-jét, az archívum SHA-256 hashét és az egyes fájlok hashét; a csomagoló ezek mellett külön rögzített kiadási fájlhasheket is ellenőriz, így egy átírt worker és átírt jegyzék együtt sem fogadható el. A megjelenítőhöz nincs szükség külső JavaScript-CDN-re. Az OpenFreeMap Liberty stílusának rögzített változata a `dist/data/map/style.json`; az alaptérkép vektoros csempéi, karakterkészletei és képi elemei az OpenFreeMaptől érkeznek. Csak a szokásos interaktív nézet kér adatokat, nincs tömeges vagy offline előtöltés.

Az OpenFreeMap nyilvános szolgáltatása jelenleg ingyenes, üzleti alkalmazásban is használható, nem igényel regisztrációt vagy API-kulcsot. A közösségi szolgáltatás nem ad SLA-garanciát. Forrás: https://openfreemap.org/ és https://openfreemap.org/quick_start/.

A keresőmezők mellett továbbra is egyetlen **Források** link vezet a `THIRD-PARTY-NOTICES.txt` jegyzékhez. A térképen is látszik az OpenFreeMap/OpenMapTiles/OpenStreetMap-forrásjelölés. Az alaptérkép adatainak és a saját összeállított városrészkatalógusnak a licence, eredete és korlátai külön szerepelnek a jegyzékben.

A normál tesztdeployhoz nincs szükség új secretre, API-kulcsra, Google Cloud-erőforrásra vagy kézi konfigurációra.
