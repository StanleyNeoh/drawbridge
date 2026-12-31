#!/bin/sh
set -eu
njs -n QuickJS -m /opt/origins.js > /etc/nginx/conf.d/drawbridge-origins.conf
