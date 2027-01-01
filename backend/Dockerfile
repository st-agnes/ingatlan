# syntax=docker/dockerfile:1
FROM mcr.microsoft.com/dotnet/sdk:8.0 AS build
WORKDIR /src
COPY backend/Otthonra.Api/Otthonra.Api.csproj backend/Otthonra.Api/
COPY backend/Otthonra.StreetIndex/Otthonra.StreetIndex.csproj backend/Otthonra.StreetIndex/
# proxy_ca is optional outside managed workspaces; never copied into an image layer.
RUN --mount=type=secret,id=proxy_ca \
    if [ -s /run/secrets/proxy_ca ]; then SSL_CERT_FILE=/run/secrets/proxy_ca dotnet restore backend/Otthonra.Api/Otthonra.Api.csproj; else dotnet restore backend/Otthonra.Api/Otthonra.Api.csproj; fi
COPY backend/Otthonra.Api/ backend/Otthonra.Api/
COPY backend/Otthonra.StreetIndex/ backend/Otthonra.StreetIndex/
COPY dist/data/settlements.json dist/data/settlements.json
COPY dist/data/agglomerations.json dist/data/agglomerations.json
COPY dist/data/credit-pricing.json dist/data/credit-pricing.json
COPY dist/data/neighborhoods.json.gz dist/data/neighborhoods.json.gz
COPY dist/data/streets.json.gz dist/data/streets.json.gz
COPY data/neighborhoods/sources/country-osm/municipalities.geojson.gz data/neighborhoods/sources/country-osm/municipalities.geojson.gz
RUN dotnet publish backend/Otthonra.Api/Otthonra.Api.csproj -c Release -o /app --no-restore
FROM mcr.microsoft.com/dotnet/aspnet:8.0
WORKDIR /app
RUN apt-get update \
    && apt-get install -y --no-install-recommends libtesseract5 tesseract-ocr-eng libgomp1 \
    && test -r /usr/share/doc/libgomp1/copyright \
    && test -r /usr/share/common-licenses/GPL-3 \
    && rm -rf /var/lib/apt/lists/*
COPY --from=build /app .
COPY --from=gcr.io/cloud-sql-connectors/cloud-sql-proxy:2.26.3 /cloud-sql-proxy /usr/local/bin/cloud-sql-proxy
COPY dist/THIRD-PARTY-NOTICES.txt /app/THIRD-PARTY-NOTICES.txt
COPY backend/THIRD-PARTY-NOTICES.txt /app/THIRD-PARTY-BACKEND-NOTICES.txt
COPY backend/cloud-sql-proxy-LICENSE.txt /app/licenses/cloud-sql-proxy-LICENSE.txt
COPY backend/tesseract-LICENSE.txt /app/licenses/tesseract-LICENSE.txt
COPY backend/leptonica-LICENSE.txt /app/licenses/leptonica-LICENSE.txt
# Return large native image buffers to the OS instead of retaining them in
# glibc's adaptively growing malloc arenas across successive uploads.
ENV ASPNETCORE_HTTP_PORTS=8080 \
    TESSDATA_PREFIX=/usr/share/tesseract-ocr/5/tessdata \
    OMP_THREAD_LIMIT=1 \
    MALLOC_MMAP_THRESHOLD_=131072
USER $APP_UID
EXPOSE 8080
ENTRYPOINT ["dotnet", "Otthonra.Api.dll"]
