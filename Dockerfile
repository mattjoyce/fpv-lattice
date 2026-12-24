# The public site alone: one program with its pages inside. Courses and scores are in /data, mounted from outside.
FROM golang:1.27.5-alpine AS build
WORKDIR /src
COPY . .
RUN CGO_ENABLED=0 go build -trimpath -ldflags=-s -o /site ./cmd/site

FROM scratch
COPY --from=build /site /site
USER 1000:1000
EXPOSE 8080
ENTRYPOINT ["/site", "-addr", ":8080", "-data", "/data/courses", "-scores", "/data/scores"]
