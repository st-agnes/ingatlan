FROM mcr.microsoft.com/devcontainers/dotnet:1-8.0-bookworm
USER root
RUN apt-get update \
    && apt-get install -y --no-install-recommends libtesseract5 tesseract-ocr-eng libgomp1 fonts-dejavu-core \
    && test -r /usr/share/doc/libgomp1/copyright \
    && test -r /usr/share/common-licenses/GPL-3 \
    && rm -rf /var/lib/apt/lists/*
ENV TESSDATA_PREFIX=/usr/share/tesseract-ocr/5/tessdata \
    OMP_THREAD_LIMIT=1 \
    MALLOC_MMAP_THRESHOLD_=131072
USER vscode
