# Architektúra és üzleti invariánsok

```mermaid
flowchart LR
    W[Magyar webes felület] --> A[JWT REST API · .NET 8]
    M[Későbbi mobilalkalmazás] --> A
    A --> D[(MySQL 8.4)]
    A --> S[Stripe Checkout]
    S -->|Aláírt webhook| A
```

A webes felület natív JavaScript-modulokból és CSS-ből áll. Az API-adapter választja el a felhasználói felület millió forintban megjelenített adatait az API teljes HUF-összegeitől. A telefonos kliens ugyanazokat a végpontokat használhatja; a backend nem függ a webes felülettől.

A felhasználó 1:N kapcsolatban áll az ingatlanokkal és a keresési igényekkel. Az aktív entitás kizárólag a munkafolyamatot választja ki; a tulajdonosi jogosultságot minden módosító kérés külön ellenőrzi. Ingatlan és keresési igény között oldalanként legfeljebb egy végleges döntés szerepel. A kölcsönös kedvelésekből egyedi párosítás lesz, ehhez tartoznak az üzenetek.

Az ajánló két szakaszt használ. Az ingatlantípus, az archiválás, saját tulajdon, közvetítő–közvetítő kapcsolat és az adott oldal korábbi döntése kizáró feltétel. Az utcán kívüli helyszínekhez földrajzilag közeli részleges találatok is megjelenhetnek. Minden megadott feltételt teljesítő pár 100%-os. Felfedezéskor előbb az összes még el nem bírált pontos találat fogy el, az 50 kártyás válaszméreten túl is. Ezután a felület külön rákérdez a részleges találatokra; az engedély az aktív entitáshoz és annak aktuális feltételeihez tartozik. Ennél az útvonalnál a backend explicit `allowApproximate=true` értéket és a pontos találatok elfogyását ellenőrzi. Közvetlen adatlapról és beérkező érdeklődésre válaszolva a másik fél publikus `listingKey` kulcsának aktív párhoz ellenőrzése engedi a részleges döntést; a többi jogosultsági és számlázási szabály azonos.

Keresőként az egyezési százalék csökkenő sorrendje az elsődleges; egyforma százaléknál előbb a már beérkezett kedvelések, majd a jobb ár-érték arány jön. Eladóként az adott szakaszon belül a beérkezett kedvelés az elsődleges, azon belül az egyezési százalék, végül a keresés specializáltsága dönt. A stabil azonosító-sorrend csak az összes üzleti szempont egyezésekor lép életbe.

Az eladói kedvelés tranzakcióban zárolja a felhasználó egyenlegét, az ingatlan és a keresési igény sorát, majd ugyanebben a tranzakcióban hozza létre a döntést, a naplóbejegyzést és adott esetben a párosítást. Az egyedi indexek a döntéspárt és a párosítást adatbázisszinten is védik. Ismételt azonos kérés nem von le újabb kreditet. Ellenkező döntés újraküldése ütközés.

A nyilvános DTO-k nem tartalmaznak felhasználói e-mail-címet, telefonszámot vagy pontos címet. Kontaktot kizárólag a saját párosítások végpontja ad vissza. A beírt publikus szövegek közismert e-mail- és magyar telefonszámformátumait a backend elutasítja; a képek vagy szándékosan elfedett kontaktadatok felismerése nincs megvalósítva.

A fizetési rendelés ára és kreditmennyisége szerveroldali. A visszatérési URL nem jogosít kreditre. A webhook aláírásának, időbélyegének, rendelésének, munkamenetének, felhasználójának és összegének ellenőrzése után a jóváírás egyetlen tranzakcióban történik. A rendelés credited állapota és az egyedi naplóazonosító ismételt webhook esetén is kizárja a dupla jóváírást.


## Egyezési százalék és rangsorolási mutatók

A százalék nem kap alappontot. Csak a megadott, az adott ingatlantípusnál alkalmazható feltételek súlya vesz részt a számításban. Minden feltételhez 0–1 közötti eltérést számolunk, majd:

`egyezés = 100 × (1 − súlyozott eltérések összege / aktív súlyok összege)`

A teljes feltételteljesítés pontosan 100; minden részleges találat legfeljebb 99, akkor is, ha a kerekítés önmagában 100-at eredményezne. Az érték 0-ig csökkenhet. Ismeretlen adat egy kért feltételnél teljes eltérés. Üres korlát vagy választék nem kérhető számon.

| Feltétel | Súly | Eltérés számítása |
|---|---:|---|
| Maximumár | 32 | Kerettúllépés / maximumár |
| Minimum szobaszám | 22 | Hiányzó szobaszám / minimum |
| Minimum alapterület | 16 | Hiányzó alapterület / minimum |
| Állapot | 10 | A legrosszabb elfogadotthoz képesti visszalépés / 3 fokozat |
| Emelet | 7 | A legközelebbi elfogadott emelettől való távolság / 5 emelet |
| Lift | 5 | Kért, de hiányzik: teljes eltérés |
| Erkély | 4 | Kért, de hiányzik: teljes eltérés |
| Falazat | 3 | Egyik elfogadott opció sem teljesül: teljes eltérés |
| Főfűtés | 2,5 | Egyik elfogadott opció sem teljesül: teljes eltérés |
| Építési korcsoport | 2 | Távolság a legközelebbi elfogadott korcsoporttól / 4 |
| Belmagasság | 1,5 | Eltérő kategória: teljes eltérés |
| Maximum alapterület | 1,25 | Túllépés / maximum |
| Maximum szobaszám | 1 | Túllépés / maximum |
| Minimumár | 0,75 | Elmaradás / minimum |
| Kilátás | 0,5 | Egyik elfogadott opció sem teljesül: teljes eltérés |

Minden eltérést legfeljebb 1-re korlátozunk. A feltételen belüli több választás alternatíva. Állapotnál a sorrend felújítandó → átlagos → jó → új/felújított; a minimumként elfogadottnál jobb állapot teljesen megfelelő. A 11. emelet választása továbbra is a 11. és afölötti emeleteket jelenti. Háznál az emelet, lift és erkély nem vesz részt a számításban.

Az ár-érték mutató alapja az alapterület osztva a millió forintban megadott árral. Háznál a telek minden négyzetmétere 0,04 négyzetméter lakóterületnek számít, de a telek hozzájárulása legfeljebb a lakóterület 20%-a. Ezt legfeljebb 25%-os, dokumentált minőségi bónusz módosítja: állapot, falazat, épületkor, kilátás, fűtés, szigetelés, energetika, légkondi, napelem, parkolás és további felszereltség. Ez rangsorolási becslés a megadott adatokból, nem piaci értékbecslés.

A specializáltság külön, 0–100 közötti mutató, a felületen százalékjellel jelenik meg. A kitöltött feltételek, a szűkebb számtartományok, a kevesebb elfogadott opció, a jobb minimumállapot és a kisebb helyszínlefedettség növeli. Nem függ a pillanatnyi hirdetésszámtól, ezért ugyanaz a keresés változatlan feltételekkel stabil értéket kap.

A backend és a böngészős demó ugyanazokat a súlyokat és képleteket használja. Az API HUF-összegeit és a demó millió forintos értékeit a relatív eltéréseknél azonos egységen belül kezeljük. A számításhoz előkészített szűrőhalmazok újrahasználhatók.

## Lekérdezési költség

Az SQL már a típus, helyszín, archiválás, tulajdonos/fióktípus és korábbi döntések alapján szűkít. Az elbírált párok kizárása korrelált `NOT EXISTS`, nem növekvő kliensoldali azonosítólista. A rangsorolás szűk mezőkészletet olvas és legfeljebb 50 pontos, illetve 50 részleges jelöltet tart meg; a teljes leírások és képhivatkozások csak a ténylegesen visszaadott kártyákhoz töltődnek be. A döntés előtti jogosultsági vizsgálat korán megállhat az első pontos jelöltnél. Az összetett indexek additív sémafrissítéssel kerülnek a meglévő adatbázisra.

Az eladói irányban a keresések kiválasztott helyszínei külön `SearchLocations` táblában, `(LocationId, SearchRequestId)` lefedő indexszel szerepelnek. Egy városkörnyék egyetlen kiválasztott azonosító marad. Az index mentéskor atomikusan frissül; a meglévő keresések 500-as csomagokban kapnak visszatölthető indexet az additív sémafrissítés alatt. Az átfedő város/kerület/városkörnyék ugyanazt a keresést egyszer adja vissza. A rangsorolás és a kártyaadatok olvasása közös RepeatableRead pillanatképet használ.

Az ajánlási DTO-k `matchDetails` tömbje feltételenként külön kezeli a keresett értéket, az ingatlan értékét és a megfelelést. Ez kizárja, hogy egy részleges kártya általános sikerjelölést mutasson egy elbukott feltételre. A szövegek csak a végül kiválasztott kártyákhoz készülnek. A tulajdonos publikus keresztneve meglévő tulajdonos-joinból érkezik; a landing a cím és név mezőkből is csak a nyilvános megjelenítéshez szükséges értéket tartja meg a korlátos cache-ben. Új séma vagy kártyánkénti tulajdonos-lekérdezés nem szükséges.

## Eladói mérés és visszajelzések

A megjelenés külön, hitelesített kliensesemény, amelyet a ténylegesen látható kártya küld. A PropertyImpressions ingatlan/felhasználó egyedi indexe miatt több keresési profil, ismételt megnyitás vagy hálózati újrapróbálás sem növeli ugyanannak az embernek a számlálóját. A konverzió ugyanebből a megjelenési körből számol egyedi párosított embereket; a statisztikai lekérdezések közös RepeatableRead pillanatképet használnak. A korábban nem mért megjelenéseket nem állítjuk elő becslésből.

A FeedbackPackages a megvett kvótát, fix 14 napos időszakot és az elfogadott válaszok számát tárolja. A FeedbackInvitations döntésenként és csomag/felhasználó páronként egyedi. A felhasználói elutasításszámláló legfeljebb 20-ig nő, így régi döntéseket nem kell minden ajánláskor újraszámolni. A kvótaellenőrzés az ingatlan és csomag zárolása alatt történik, beleértve a legfeljebb 15 perces függő foglalásokat. A kérdés és a válasz egyetlen rögzített kategóriából áll; nincs új szabad szöveges kapcsolati csatorna.

A csomagvásárlás és visszatérítés külön egyedi könyvelési kulcsot kap. A visszatérítés a hiányzó válaszok számát írja jóvá egyszer, és privát csomagértesítést készít. Az actor/owner felhasználó, ingatlan, csomag sorrendben vett sorzárak védik az egyidejű vásárlást, válaszadást és lejáratot. A válasz idejét a zárak megszerzése után ellenőrizzük. A meglévő Scheduler, worker és belépés/olvasás közbeni felzárkózás ugyanazt a tartós elszámolót használja, nem az API indulásainak száma dönti el a pénzügyi eseményeket.

## Célzott frissítés és az előre betöltött ajánlatok

A felfedezésben betöltött legfeljebb 50 ajánlat munkamenethez, felhasználóhoz, aktív profilhoz és keresési feltételekhez kötött, memóriában tartott sor. A sikeresen visszaigazolt döntés csak az érintett párt veszi ki; a következő kártyához nem kell újra lekérni a saját profilokat, a teljes ajánlatlistát vagy a függő visszajelzést. A döntés válasza tartalmazza a szerver által elfogadott egyenleget és a visszajelzéskérést, kölcsönösségnél pedig az adott párosítás kontaktadatait. A vékony párosítási válasz `messagesIncluded:false` jelzése miatt egy már betöltött beszélgetés előzményeit nem írhatja felül üres tömb.

Teljes, 50 elemű csomag után a sor legfeljebb 10 megmaradt ajánlatnál egyetlen háttérkéréssel egészül ki. Az összevonás a sorban már szereplő és időközben elbírált párokat is kiszűri; a megnyitott kártya és párbeszédablak közben nem cserélődhet le. Rövid, utolsó csomagnál nincs fölös ismételt utánkérés. A pontos találatok elsőbbsége és a részleges találatokhoz kért hozzájárulás továbbra is érvényes. Új pontos találat érkezésekor a következő biztonságos művelethatáron váltunk vissza; a korábbi kártyára adott kattintást nem alkalmazzuk egy másik hirdetésre. A szerver minden döntésnél ismét ellenőrzi a jogosultságot és az üzleti feltételeket.

Profil-, feltétel- vagy munkamenetváltás, kijelentkezés és kifejezett frissítés érvényteleníti a korábbi ajánlási kéréseket. A visszatéréskor végzett állapotellenőrzés és a másik lapon megváltozott profil kezelése megmarad. Egy korábbi fiók, profil vagy feltételhalmaz késői válasza nem kerülhet az új sorba. Ez nem tartós, közös vagy időkorlát nélküli ajánlási gyorsítótár.

A képlapozás helyi felületi művelet. Az üzenetküldés a mentett üzenetet visszaadó nyugtát azonnal megjeleníti a szerkesztő újraépítése nélkül. Ezután egy háttérlekérés kizárólag az aktuális beszélgetést frissíti, hogy a küldés közben érkezett válasz is megjelenjen; a többi beszélgetést és a saját profilokat nem olvassa újra. A piszkozat és a fókusz megmarad, korábbi frissítés nem írhat felül újabb küldési nyugtát, a háttérolvasás hibája pedig nem változtatja sikertelenné az elfogadott küldést. A kreditfeltöltés visszaigazolása tartalmazza az egyenleget és a létrejött naplósort; a Stripe-jóváírás továbbra is a hitelesített webhookhoz kötött. Mentési és olvasottsági hibák nem válthatók át sikerre, és bizonytalan kimenetelű írás nem küldhető újra automatikusan.

A publikus adatlap megnyitásakor nem töltjük le előre a térképes leírót. A helyszínre kattintás egyszer kéri le, majd az eredményt közvetlenül átadja az adott térképnézetnek; közvetlen térképes URL vagy újratöltés új leírót kér. Az átadás az adott útvonalhoz és munkamenethez kötött, és megőrzi a cím láthatósági szabályait. Megjegyzett vármegyénél a landing rögtön annak válogatását kéri. A lecserélt autocomplete- és megyelekérések megszakíthatók, a késői válaszok elleni generációs ellenőrzés pedig megszakítást nem tisztelő szolgáltatásnál is megmarad.

Az audit során megtartottuk az indokolt jogosultsági és tulajdonosi olvasásokat, a tranzakciókat, a pontos/részleges találati kaput, az explicit olvasottsági nyugtákat és a visszatérítések tartós, egyszeri elszámolását. A párosítások kontaktjai és üzenetei az engedélyezett párokra csoportos SQL-lekérdezésből érkeznek, nem kártyánként külön; a jelentések két vetülete egy közös lekérdezésből készül. A vékony, döntéstörténet nélküli sajátprofil-lekérés nem indítja el még egyszer a `/me` által már elvégzett visszatérítési felzárkózást; a teljes történeti olvasás ezt továbbra is elvégzi.

A párosítási API alapértelmezett `messageMode=full` működése kompatibilis marad a korábbi hívókkal. A felület a párosításkártyákhoz `none`, a chatlistához `latest` módot kér: utóbbinál páronként csak az utolsó üzenet és az olvasatlan darabszám érkezik. A megnyitott beszélgetés `full` módú, pontos `matchId` szűrésű olvasás; az engedélyezett párt az SQL még a kontaktok és előzmények betöltése előtt szűri. A részleges válasz nem tekinthető a felhasználó összes párosítását vagy üzenetét leíró teljes pillanatképnek, és nem írhatja nullára más beszélgetések számlálóit.
