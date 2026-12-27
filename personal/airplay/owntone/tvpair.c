// Pairs with an AirPlay TV on one connection: the TV's code is asked for only
// after the TV has answered the first pairing step. "self" checks the exchange
// against pair_ap's own server instead of a TV.
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>
#include <unistd.h>
#include <fcntl.h>
#include <netdb.h>
#include <sys/socket.h>
#include <sys/time.h>
#include <sodium.h>
#include <gcrypt.h>
#include "pair.h"

static int fd = -1, cseq = 1;
static struct pair_setup_context *srv;

static int post(const char *method, const char *path, const uint8_t *body, size_t len, uint8_t *out, size_t *outlen)
{
  static char buf[65536];
  size_t have = 0, want = 0, clen = 0;
  ssize_t n;
  char *end = NULL, *p;
  int code = 0;

  if (srv)
    {
      uint8_t *r; size_t rl;
      if (strcmp(path, "/pair-setup")) return 200;
      if (pair_setup(&r, &rl, srv, body, len) < 0) { printf("server: %s\n", pair_setup_errmsg(srv)); if (!r) return 500; }
      memcpy(out, r, rl); *outlen = rl; free(r);
      return 200;
    }

  n = snprintf(buf, sizeof(buf), "%s %s RTSP/1.0\r\nCSeq: %d\r\nUser-Agent: AirPlay/381.13\r\nX-Apple-HKP: 3\r\nContent-Type: application/octet-stream\r\nContent-Length: %zu\r\n\r\n", method, path, cseq++, len);
  if (len) memcpy(buf + n, body, len);
  if (write(fd, buf, n + len) != (ssize_t)(n + len)) { printf("%s: the TV closed the connection\n", path); return -1; }
  while (!end || have < want)
    {
      n = read(fd, buf + have, sizeof(buf) - 1 - have);
      if (n <= 0) { printf("%s: no answer\n", path); return -1; }
      have += n; buf[have] = 0;
      if (!end && (end = strstr(buf, "\r\n\r\n")))
	{
	  sscanf(buf, "%*s %d", &code);
	  p = strcasestr(buf, "\r\nContent-Length:");
	  if (p && p < end) clen = strtoul(p + 17, NULL, 10);
	  want = end + 4 - buf + clen;
	  if (want >= sizeof(buf)) return -1;
	}
    }
  if (out) { if (clen > 8192) return -1; memcpy(out, end + 4, clen); *outlen = clen; }
  printf("%s: %d\n", path, code);
  return code;
}

static int ask(char *pin, size_t size)
{
  FILE *f = popen("/usr/bin/osascript -e 'text returned of (display dialog \"Type the code on the TV now. If it just changed, use the new one.\" default answer \"\" with title \"Pair the TV\" giving up after 110)'", "r");
  if (!f) return -1;
  pin[0] = 0;
  if (!fgets(pin, size, f)) pin[0] = 0;
  pclose(f);
  pin[strcspn(pin, "\r\n ")] = 0;
  return strlen(pin) >= 4 && strspn(pin, "0123456789") == strlen(pin) ? 0 : -1;
}

int main(int argc, char **argv)
{
  struct pair_setup_context *first, *c;
  uint8_t in[8192], m2[8192], *out;
  size_t inlen = 0, m2len = 0, len;
  char pin[32];
  const char *keys;
  setvbuf(stdout, NULL, _IONBF, 0);
  if (argc < 5) { fprintf(stderr, "usage: tvpair host|self port device-id keyfile [self code]\n"); return 2; }
  if (sodium_init() < 0 || !gcry_check_version(NULL)) return 1;
  gcry_control(GCRYCTL_DISABLE_SECMEM, 0);
  gcry_control(GCRYCTL_INITIALIZATION_FINISHED, 0);

  if (!strcmp(argv[1], "self"))
    srv = pair_setup_new(PAIR_SERVER_HOMEKIT, "0420", NULL, NULL, "0011223344556677");
  else
    {
      struct addrinfo hints = { .ai_family = AF_INET, .ai_socktype = SOCK_STREAM }, *ai;
      struct timeval tv = { .tv_sec = 15 };
      if (getaddrinfo(argv[1], argv[2], &hints, &ai)) { printf("TV not found\n"); return 1; }
      fd = socket(AF_INET, SOCK_STREAM, 0);
      setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &tv, sizeof(tv));
      if (connect(fd, ai->ai_addr, ai->ai_addrlen)) { perror("connect"); return 1; }
    }

  if (post("POST", "/pair-pin-start", NULL, 0, NULL, NULL) != 200) return 1;
  first = pair_setup_new(PAIR_CLIENT_HOMEKIT_NORMAL, "0000", NULL, NULL, argv[3]);
  out = pair_setup_request1(&len, first);
  if (!out || post("POST", "/pair-setup", out, len, m2, &m2len) != 200) return 1;
  // The first step says nothing about the code, so check the answer and start again with the real one.
  if (pair_setup_response1(first, m2, m2len) < 0) { printf("step 1: %s\n", pair_setup_errmsg(first)); return 1; }
  printf("step 1: ok\n");

  if (argc > 5) snprintf(pin, sizeof(pin), "%s", argv[5]);
  else if (ask(pin, sizeof(pin)) < 0) { printf("no code typed\n"); return 1; }

  c = pair_setup_new(PAIR_CLIENT_HOMEKIT_NORMAL, pin, NULL, NULL, argv[3]);
  free(pair_setup_request1(&len, c));
  if (pair_setup_response1(c, m2, m2len) < 0) return 1;
  out = pair_setup_request2(&len, c);
  if (!out || post("POST", "/pair-setup", out, len, in, &inlen) != 200) return 1;
  if (pair_setup_response2(c, in, inlen) < 0) { printf("step 2: %s\n", pair_setup_errmsg(c)); return 1; }
  printf("step 2: ok, the code was accepted\n");
  out = pair_setup_request3(&len, c);
  if (!out || post("POST", "/pair-setup", out, len, in, &inlen) != 200) return 1;
  if (pair_setup_response3(c, in, inlen) < 0 || pair_setup_result(&keys, NULL, c) < 0) { printf("step 3: %s\n", pair_setup_errmsg(c)); return 1; }

  int k = open(argv[4], O_WRONLY | O_CREAT | O_TRUNC, 0600);
  if (k < 0 || write(k, keys, strlen(keys)) != (ssize_t)strlen(keys)) { perror("key file"); return 1; }
  close(k);
  printf("PAIRED. Key saved.\n");
  return 0;
}
