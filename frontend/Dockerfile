FROM nginx:1.27-alpine

RUN apk --no-cache add curl

COPY nginx.conf /etc/nginx/conf.d/default.conf

RUN chown -R nginx:nginx /etc/nginx/conf.d && \
    chown -R nginx:nginx /var/cache/nginx && \
    chown -R nginx:nginx /var/log/nginx

USER nginx

EXPOSE 80

HEALTHCHECK --interval=10s --timeout=5s --retries=5 \
  CMD curl -f http://127.0.0.1/ || exit 1
