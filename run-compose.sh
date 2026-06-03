#!/usr/bin/env bash
set -e

: "${RUNTIME_ENV:="prod"}"
DOCKER_COMMAND="$1"

COMPOSE_BIN="docker compose"
if ! sh -c "$COMPOSE_BIN version" &>/dev/null; then
    COMPOSE_BIN="docker-compose"
fi

AUTO_USE_SELF_SIGNED_SSL=0
COMPOSE_PATH_ARGS=(--env-file ./.env -f docker-compose.yml)

if [[ "$RUNTIME_ENV" == "prod" ]]; then
    COMPOSE_PATH_ARGS+=(-f docker-compose.prod.yml)
else
    AUTO_USE_SELF_SIGNED_SSL=1
    COMPOSE_PATH_ARGS+=(-f docker-compose.dev.yml)
    touch mailpit-ui-logins.txt
fi
: "${USE_SELF_SIGNED_SSL:="$AUTO_USE_SELF_SIGNED_SSL"}"

: "${HOST_URL:="localhost"}"

# Override this if running the backend outside docker - e.g., to `http://localhost:8000`
: "${BACKEND_DJANGO_HOST_URL:="http://unix:/run/gunicorn/gunicorn.sock:/"}"

# Convenience util; auto-add EC2 hostname, if known
if [[ -n $ADD_EC2_HOST ]] && (which ec2metadata > /dev/null); then
    EC2_HOST=$(ec2metadata --public-hostname)
    echo "EC2 - allowing extra host of $EC2_HOST"
    if [[ -n "$EXTRA_ALLOWED_HOSTS" ]]; then
        EXTRA_ALLOWED_HOSTS="${EXTRA_ALLOWED_HOSTS}|${EC2_HOST}"
    else
        EXTRA_ALLOWED_HOSTS="$EC2_HOST"
    fi
fi

# Make sure main host is in extra_allowed_hosts
if [[ $HOST_URL != "localhost" ]] && ! (echo "$EXTRA_ALLOWED_HOSTS" | grep --silent "$HOST_URL"); then
    EXTRA_ALLOWED_HOSTS="${EXTRA_ALLOWED_HOSTS}|${HOST_URL}"
fi

HOST_URL_WITH_PROTOCOL=https://$HOST_URL

cat 1>&2 <<EOF
=============================
Runtime configuration:
  RUNTIME_ENV = $RUNTIME_ENV
  COMPOSE_BIN = $COMPOSE_BIN
  COMMAND = $DOCKER_COMMAND
  HOST_URL = $HOST_URL
  HOST_URL_WITH_PROTOCOL = $HOST_URL_WITH_PROTOCOL
  BACKEND_DJANGO_HOST_URL = $BACKEND_DJANGO_HOST_URL
  EXTRA_ALLOWED_HOSTS = $EXTRA_ALLOWED_HOSTS
EOF

# SSL configuration
SSL_CERT_FILE="/etc/letsencrypt/live/$HOST_URL/fullchain.pem"
SSL_PRIVKEY_FILE="/etc/letsencrypt/live/$HOST_URL/privkey.pem"
if  { [[ "$HOST_URL" == "localhost" ]] || [[ $USE_SELF_SIGNED_SSL -eq 1 ]] ; } && [[ $DOCKER_COMMAND != "build" ]]; then
    echo "Using self-signed SSL certificate" 1>&2
    SSL_CERT_FILE="./cert.pem"
    SSL_PRIVKEY_FILE="./privkey.pem"

    # If keys don't exist OR are expired, generate new ones
    if ! [[ -f $SSL_CERT_FILE ]] || ! (openssl x509 -pubkey -in $SSL_CERT_FILE -noout -checkend 0 > /dev/null); then
        echo "Generating fresh keys..." 1>&2
        openssl req -x509 -nodes -newkey rsa:2048 -days 60 -keyout "$SSL_PRIVKEY_FILE" -out $SSL_CERT_FILE -subj '/CN=localhost' 1>&2
        echo "Keys generated." 1>&2
    fi
fi

: && \
    RUNTIME_ENV=$RUNTIME_ENV \
    HOST_URL=$HOST_URL \
    HOST_URL_WITH_PROTOCOL=$HOST_URL_WITH_PROTOCOL \
    BACKEND_DJANGO_HOST_URL=$BACKEND_DJANGO_HOST_URL \
    EXTRA_ALLOWED_HOSTS=$EXTRA_ALLOWED_HOSTS \
    SSL_CERT_FILE=$SSL_CERT_FILE \
    SSL_PRIVKEY_FILE=$SSL_PRIVKEY_FILE \
    $COMPOSE_BIN "${COMPOSE_PATH_ARGS[@]}" "$@"
