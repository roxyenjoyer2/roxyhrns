#!/usr/bin/env bash
# Runs the private search engine that Roxy uses. Only this computer can reach it.
#   searxng.sh start | stop | update | logs
set -euo pipefail
here=$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")
name=roxyhrns-searxng
image=docker.io/searxng/searxng:latest
port=${ROXY_SEARCH_PORT:-8890}

start() {
	docker rm -f "$name" >/dev/null 2>&1 || true
	# The key only signs this instance's own links, so a new one at each start is fine.
	SEARXNG_SECRET=$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n') docker run -d --name "$name" \
		--restart unless-stopped \
		--publish "127.0.0.1:$port:8080" \
		--env SEARXNG_SECRET \
		--volume "$here/settings.yml:/etc/searxng/settings.yml:ro" \
		--tmpfs /var/cache/searxng:mode=1777 \
		--cap-drop ALL --security-opt no-new-privileges \
		--memory 1g --pids-limit 256 \
		"$image" >/dev/null
	for _ in $(seq 60); do
		if curl -fs -m 2 "http://127.0.0.1:$port/healthz" >/dev/null; then
			echo "SearXNG is running on http://127.0.0.1:$port"
			return
		fi
		sleep 0.5
	done
	echo "SearXNG did not start. Its log:" >&2
	docker logs --tail 30 "$name" >&2
	exit 1
}

case "${1:-}" in
	start) start ;;
	stop) docker rm -f "$name" >/dev/null && echo "Stopped and removed." ;;
	update) docker pull "$image" && start ;;
	logs) docker logs --tail 50 "$name" ;;
	*) sed -n '2,3s/^# *//p' "$0" && exit 1 ;;
esac
