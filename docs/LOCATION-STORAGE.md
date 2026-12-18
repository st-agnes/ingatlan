# Helyszínek egyetlen hiteles tárolási helyen

## Érdemi táblák

| Tábla | Szerep |
|---|---|
| `Properties` | Cím, kanonikus település-/kerületazonosító, ellenőrzött utcaazonosító és kötelező `Properties.Position` térbeli pont. |
| `SearchRequests` | Keresési igény és annak egyéb feltételei. |
| `SearchLocations` | Keresésenként a kiválasztott helyek: `SearchLocations.SearchRequestId`, `SearchLocations.LocationId`, `SearchLocations.SortOrder`. Összetett PK az első két oszlop, FK a `SearchRequests.Id` oszlopra; fordított helyszínindex megmarad. |
| `PropertyNeighborhoods` | `PropertyNeighborhoods.PropertyId`, `PropertyNeighborhoods.NeighborhoodId`: az ingatlant tartalmazó városrészek. Összetett PK, FK a `Properties.Id` oszlopra, fordított városrészindex. |
| `MatchingLocationAreas` | Település-, kerület- és városrész-poligonok; típus, befoglaló téglalap, térben indexelt eredeti geometria. |
| `MatchingLocationMembers` | Kiválasztható helyszín és annak poligonjai. Az agglomeráció több tagtelepülésre mutat; `MatchingLocationMembers.AreaId` FK a `MatchingLocationAreas.Id` oszlopra. |

A címhez szükséges település-/kerületnevek és a meglévő indexelt megjelenítési adatok megmaradnak. A térbeli koordináta, a kapcsolati listák és a városrész-geometriák nem tárolódnak két helyen. A megjelenítési nevet tároló `Properties.Neighborhood` oszlop megszűnt: az API a már betöltött `PropertyNeighborhoods` azonosítóit oldja fel a memóriabeli, rögzített városrészkatalógusban. A CLR-modellek néhány JSON- és skaláradaptere kizárólag az API/domain kód számára állítja elő a meglévő adatalakot, ezek nem adatbázisoszlopok.

## Utcakatalógus

A postai XML feldolgozása külön offline adat-előkészítés. A településnevek feloldása a saját 3155 településes katalógusra már itt megtörténik; feloldatlan névnél az előállítás megáll. A build a rögzített katalógusból kész keresőindexet ágyaz az API-ba. A deploy nem tölti le és nem másolja MySQL-be az utcákat.

Mentéskor az API ellenőrzi a település, kerület, utcanév és kiválasztott utcaazonosító összhangját. A `Properties.StreetId` kötelező `NOT NULL` mező; a közterület nevét külön `Properties.Street` oszlop már nem tárolja. Az API a nevet az azonosítóhoz tartozó memóriabeli katalógusbejegyzésből olvassa. Telepítéskor a korábbi adatokon egyszer, verziózottan ugyanez az ellenőrzés fut, és az egyértelműen feloldható régi utcanevek helyére katalógusazonosító kerül. Ezután az ajánló SQL közvetlenül a `Properties.StreetId` értékével szűr, a `Properties.HideStreet` figyelembevételével. Nincs új SQL-join vagy keresésenkénti konzisztencia-ellenőrzés.

## Térbeli keresés

A `Properties.Position` POINT NOT NULL SRID4326, térbeli indexszel. A nem tárolt szélesség/hosszúság adapterek a pontból származnak; az NTS-ben X=hosszúság, Y=szélesség. Az integrációs ellenőrzés SQL `ST_Longitude` és `ST_Latitude` függvényekkel is igazolja ezt.

Mentéskor a pontot a `MatchingLocationAreas.Kind='neighborhood'` poligonokhoz soroljuk. Pontos városrészszűréskor már a `PropertyNeighborhoods` indexét használjuk. Közeli részleges találatnál a pont és a kiválasztott eredeti területek legkisebb távolságát MySQL számolja. Az exact lekérdezés nem végez távolságszámítást; a fokozatos térbeli előszűrés és a legfeljebb50 eredmény szabálya megmarad.

## Olvasási teljesítmény

A kapcsolatok betöltése indexelt, közös lekérdezésekben történik, N+1 kérdéssorozat nélkül. A városrésznevek feloldása nem indít további SQL-lekérdezést vagy térbeli számítást. A több kapcsolati lista nem képez egymással kartéziánus szorzatot. A landing mintaválasztó minimális, natív scalar streamet és indexelt kapcsolati aggregációt használ, a teljes hirdetésállomány EF-beli pufferelése nélkül. A felhasználó által megadott helyszínsorrend a `SearchLocations.SortOrder` alapján megmarad. A megőrzött `SearchRequests.City` és `SearchRequests.DistrictsJson` névmetaadat ugyanabból a kiválasztásból, a kapcsolatokkal egy tranzakcióban frissül; párhuzamos szerkesztésnél sem maradhat egy korábbi lista metaadata.

A séma átállításának és a koordinátahiányos régi TEST adatok kezelésének részletei: [telepítési inicializálás](DEPLOYMENT-INITIALIZATION.md).
