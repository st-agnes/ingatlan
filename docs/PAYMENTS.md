# Bankkártyás kreditvásárlás · Stripe Checkout

A .NET API Stripe Checkout fizetési integrációt tartalmaz. Az integráció használatához saját Stripe-fiók, teszteléshez tesztkulcsok, éles vásárláshoz éles kulcsok és HTTPS-en elérhető webhook szükséges. A kulcsokat kizárólag a backend környezetében kell beállítani; nem kerülnek a webes forrásba.

Szerveroldali változók:

```text
Stripe__SecretKey=sk_test_...
Stripe__WebhookSecret=whsec_...
Stripe__SuccessUrl=https://sajat-felulet.hu/?payment=success#credits
Stripe__CancelUrl=https://sajat-felulet.hu/?payment=cancel#credits
```

Fejlesztéskor a visszatérési cím lehet `http://localhost:8080/#credits`. Éles környezetben HTTPS szükséges. A visszatérési URL soha nem ír jóvá kreditet: ezt kizárólag az aláírt Stripe-esemény teheti meg. Kulcsok vagy megfelelő visszatérési címek nélkül a vásárlási végpont 503-as hibával válaszol, pénzlevonás nélkül.

## Kliens és webhook

A bejelentkezett kliens `POST /api/credits/checkout` kérést küld `{ "amount": 20 }`, `{ "amount": 60 }` vagy `{ "amount": 150 }` törzzsel. Az egységes ár 250 Ft/kredit, a csomagárak így 5000 / 15 000 / 37 500 Ft. A központi forrás a `dist/data/credit-pricing.json`: a backend ezt ágyazza be, a frontend ebből generált modult használ. Változtatás után a `node scripts/generate-credit-pricing.mjs` parancs frissíti a modult, a CI pedig ellenőrzi az egyezést. A Checkout a kliens által küldött ár helyett mindig a szerver számítását használja. A válasz `{orderId,checkoutUrl}`; a kliens a Stripe által visszaadott biztonságos Checkout-oldalra navigál. Kártyaadatok az Otthonra szerveréhez nem jutnak el. A Stripe HUF kártyaterhelés két tizedes jegyű legkisebb egységét használjuk: az 5000 Ft értéke a Stripe API-ban 500000. Ez eltér a HUF-kifizetések speciális kerekítési szabályától.

A Stripe webhook célja:

```text
POST https://sajat-api.hu/api/payments/stripe/webhook
```

Engedélyezett események: `checkout.session.completed`, `checkout.session.async_payment_succeeded`, valamint a képhelyfizetések újrapróbálásához `checkout.session.expired`. A feldolgozás csak `payment_status=paid` állapotnál ad kreditet. Az API ellenőrzi a nyers törzs HMAC-SHA256 aláírását, az időbélyeg legfeljebb 5 perces eltérését, a rendelésazonosítót, a felhasználóazonosítót, a Checkout-munkamenetet, az összeget és a pénznemet. A rendelés és a felhasználó zárolása, az egyenlegmódosítás és a naplóbejegyzés egy MySQL-tranzakcióban történik. Ismételt esemény nem ad újabb kreditet; a napló elsődleges kulcsaként használt rendelésazonosító külön egyediségi védelmet ad.

A fizetés elindításának hálózati ismétléseihez a Stripe-kérés rendeléshez kötött `Idempotency-Key` fejlécet használ. A fizetési megbízások a `PaymentOrders` táblában maradnak, így az elakadt vagy visszamondott fizetések később egyeztethetők. A jelen verzió nem tartalmaz visszatérítési vagy chargeback-kezelő adminisztrációt; indulás előtt a szolgáltatóval ezeket az üzleti folyamatokat is meg kell határozni.

## Beüzemelési ellenőrzés

A sémát új adatbázisnál az EF `EnsureCreated` hozza létre; a meglévő adatbázis bővítését a verziózott `SchemaUpgrade` végzi a telepítési inicializálóban. A kiszolgáló példányok induláskor nem alakítják át a sémát.

Saját Stripe tesztmódban ellenőrizendő: sikeres fizetés egyszeri jóváírással, visszamondott fizetés jóváírás nélkül, hibás/lejárt aláírás elutasítása, ugyanazon esemény ismételt és párhuzamos kézbesítése, eltérő összeg elutasítása. Az automatizált tesztek a fizetési szolgáltatót helyettesített HTTP-válaszokkal ellenőrzik. Saját Stripe-kulcs nélkül külső Stripe-végpontot nem hívtunk, és fizetés nem történt.


## Fizetett fényképhelyek

Az ingatlan létrehozása a még inaktív képhelyeket is rögzíti. A képek feltöltése csak a szerver által igazolt aktiválás után indulhat; a fél éves érvényesség az aktiválás időpontjából számítódik. Új fióknál az első vásárlás bankkártyás. A későbbi vásárlásoknál az engedélyezett kreditfizetés és a bankkártya is választható.

A bankkártyás indítás végpontja:

```text
POST /api/properties/{propertyId}/photo-purchases/{purchaseId}/checkout
{"requestId":"egy-érvényes-UUID"}
```

A válasz `{orderId,purchaseId,checkoutUrl}`. Ha a vásárlás már teljesült, a válasz `paid:true` és `checkoutUrl:null`; ilyenkor a kliens a vásárlás hitelesített státuszvégpontjából folytatja a folyamatot. A Checkout a képhelyek árát mutatja. Az összeg és a szükséges kreditek szerveroldali pillanatképe a foglaláshoz kötött, a kliens nem küld árat.

A szerver előbb rögzíti a bankkártyás fizetési módot és a rendelést, majd adatbáziszárolások nélkül hívja a Stripe-ot. Az ismétlések ugyanazt a függő rendelést és Stripe-idempotenciakulcsot használják. A lemondási visszatérés önmagában nem törli a rendelést. Csak az aláírt, megfelelő rendeléshez kötött lejárati esemény enged új Checkout-kísérletet ugyanahhoz a képhelyfoglaláshoz.

A hitelesített fizetési esemény a teljes szükséges kreditet jóváírja, majd ugyanabban a tranzakcióban felhasználja az eredeti képhelyek aktiválására. A két naplósor azonosítója a rendelés, illetve a képhelyvásárlás azonosítója; ismételt esemény nem ismétli meg egyik tételt sem, és a kezdő kreditegyenleg nem fogy el. Egy kivételesen második, valóban kifizetett rendelés értéke kreditegyenlegként megmarad, de nem aktiválja vagy hosszabbítja meg újra ugyanazokat a képhelyeket.

A fotós visszatérés a konfigurált visszatérési cím originjén a `#onboarding` útvonalat nyitja. A fotós visszatérés külön konfigurálásához a `Stripe__PhotoSuccessUrl` és `Stripe__PhotoCancelUrl` szerveroldali beállítások használhatók; ezek ugyanarra a felületi originre mutassanak, ahol a helyi képpiszkozat készült. HTTPS szükséges, kivéve helyi fejlesztést. A visszatérés nem bizonyít sikeres fizetést: a kliens a szervertől ellenőrzi a státuszt. Függő vagy lemondott fizetésnél nem kezd feltölteni és nem irányít át automatikusan ismét a szolgáltatóhoz.

A dev környezetben kizárólag saját Stripe tesztkulcs és a teszt-webhook aláírási titka használható. A fenti három eseményt a saját teszt-webhookhoz kell engedélyezni. A `PhotoPaymentTests` hamis HTTP-válaszokkal, külső szolgáltatáshívás nélkül ellenőrzi az árat, a kötéseket, az újrapróbálást, az egyszeri aktiválást és a naplózást; ez nem helyettesíti a saját Stripe tesztmódban végzett teljes fizetési próbát.
