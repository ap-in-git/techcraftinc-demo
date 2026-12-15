// Simple HTTP load generator for the ticket booking API using only the Go
// standard library (no external load-testing tools).
//
// Example:
//
//	go run ./cmd/loadtest -requests 50000 -concurrency 5000 \
//	  -users-file /tmp/load_users.txt -key-prefix load1
package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"math"
	"net"
	"net/http"
	"os"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

type workerStats struct {
	latencies []time.Duration
	statuses  map[int]int
	errs      map[string]int
}

func main() {
	base := flag.String("base", "http://localhost:8080", "API base URL")
	eventID := flag.String("event", "10000000-0000-4000-8000-000000000001", "event ID")
	tierID := flag.String("tier", "30000000-0000-4000-8000-000000000003", "tier ID (default GA)")
	userID := flag.String("user", "20000000-0000-4000-8000-000000000001", "X-User-Id when -users-file is not supplied")
	usersFile := flag.String("users-file", "", "optional file with one user UUID per line")
	requests := flag.Int("requests", 50000, "total requests")
	concurrency := flag.Int("concurrency", 2000, "max in-flight requests")
	qty := flag.Int("qty", 1, "quantity per request")
	timeout := flag.Duration("timeout", 60*time.Second, "per-request timeout")
	keyPrefix := flag.String("key-prefix", "load", "Idempotency-Key prefix (request index is appended)")
	progressEvery := flag.Duration("progress", 5*time.Second, "progress print interval (0 disables)")
	maxRetries := flag.Int("max-retries", 2, "retry transient transport errors with the same Idempotency-Key")
	retryDelay := flag.Duration("retry-delay", 25*time.Millisecond, "delay between transport-error retries")
	flag.Parse()

	users := []string{*userID}
	if *usersFile != "" {
		loaded, err := loadUsers(*usersFile)
		if err != nil {
			fmt.Fprintf(os.Stderr, "read users file: %v\n", err)
			os.Exit(1)
		}
		if len(loaded) == 0 {
			fmt.Fprintln(os.Stderr, "users file is empty")
			os.Exit(1)
		}
		users = loaded
	}

	if *concurrency < 1 {
		*concurrency = 1
	}
	if *requests < 1 {
		fmt.Fprintln(os.Stderr, "requests must be > 0")
		os.Exit(1)
	}

	payload := []byte(fmt.Sprintf(
		`{"eventId":"%s","items":[{"tierId":"%s","qty":%d}]}`,
		*eventID, *tierID, *qty,
	))
	bookingURL := strings.TrimRight(*base, "/") + "/api/bookings"

	tr := &http.Transport{
		Proxy: nil,
		DialContext: (&net.Dialer{
			Timeout:   5 * time.Second,
			KeepAlive: 30 * time.Second,
		}).DialContext,
		MaxIdleConns:          *concurrency * 2,
		MaxIdleConnsPerHost:   *concurrency * 2,
		MaxConnsPerHost:       *concurrency,
		IdleConnTimeout:       90 * time.Second,
		ExpectContinueTimeout: time.Second,
		DisableCompression:    true,
		ForceAttemptHTTP2:     false,
	}
	client := &http.Client{Transport: tr, Timeout: *timeout}

	fmt.Printf("loadtest: base=%s requests=%d concurrency=%d users=%d qty=%d timeout=%s\n",
		*base, *requests, *concurrency, len(users), *qty, timeout.String())
	printEventState(client, *base, *eventID)

	var next atomic.Int64
	var done atomic.Int64
	var retries atomic.Int64
	var wg sync.WaitGroup
	statsCh := make(chan *workerStats, *concurrency)
	start := time.Now()

	stopProgress := make(chan struct{})
	if *progressEvery > 0 {
		go func() {
			t := time.NewTicker(*progressEvery)
			defer t.Stop()
			for {
				select {
				case <-stopProgress:
					return
				case <-t.C:
					fmt.Printf("  ... progress %d/%d (%.1f%%), %.0f req/s\n",
						done.Load(), *requests, 100*float64(done.Load())/float64(*requests),
						float64(done.Load())/time.Since(start).Seconds())
				}
			}
		}()
	}

	for w := 0; w < *concurrency; w++ {
		wg.Add(1)
		go func(worker int) {
			defer wg.Done()
			st := &workerStats{statuses: map[int]int{}, errs: map[string]int{}}
			for {
				i := int(next.Add(1))
				if i > *requests {
					break
				}
				uid := users[(i-1)%len(users)]
				key := fmt.Sprintf("%s-%d", *keyPrefix, i)

				reqStart := time.Now()
				var resp *http.Response
				var err error
				buildFailed := false
				for attempt := 0; ; attempt++ {
					req, buildErr := http.NewRequestWithContext(context.Background(), http.MethodPost, bookingURL, bytes.NewReader(payload))
					if buildErr != nil {
						err = buildErr
						buildFailed = true
						break
					}
					req.Header.Set("Content-Type", "application/json")
					req.Header.Set("X-User-Id", uid)
					req.Header.Set("Idempotency-Key", key)

					resp, err = client.Do(req)
					if err == nil {
						break
					}
					if attempt >= *maxRetries || !retryableTransportError(err) {
						break
					}
					retries.Add(1)
					if *retryDelay > 0 {
						time.Sleep(*retryDelay)
					}
				}
				lat := time.Since(reqStart)
				st.latencies = append(st.latencies, lat)
				if err != nil {
					if buildFailed {
						st.errs["build_request"]++
					} else {
						st.errs[classifyErr(err)]++
					}
					done.Add(1)
					continue
				}
				_, _ = io.Copy(io.Discard, resp.Body) // drain for connection reuse
				resp.Body.Close()
				st.statuses[resp.StatusCode]++
				done.Add(1)
			}
			statsCh <- st
		}(w)
	}

	// Periodic progress printer uses done; wait for workers below.
	wg.Wait()
	close(stopProgress)
	close(statsCh)
	elapsed := time.Since(start)

	totalLat := make([]time.Duration, 0, *requests)
	statuses := map[int]int{}
	errs := map[string]int{}
	for st := range statsCh {
		totalLat = append(totalLat, st.latencies...)
		for k, v := range st.statuses {
			statuses[k] += v
		}
		for k, v := range st.errs {
			errs[k] += v
		}
	}

	fmt.Println()
	fmt.Printf("elapsed: %.2fs   requests completed: %d   rps: %.1f\n",
		elapsed.Seconds(), done.Load(), float64(done.Load())/elapsed.Seconds())

	fmt.Print("status codes: ")
	codes := make([]int, 0, len(statuses))
	for k := range statuses {
		codes = append(codes, k)
	}
	sort.Ints(codes)
	for _, k := range codes {
		fmt.Printf("%d=%d ", k, statuses[k])
	}
	fmt.Println()

	if n := retries.Load(); n > 0 {
		fmt.Printf("client retries (same Idempotency-Key): %d\n", n)
	}
	errTotal := 0
	for _, v := range errs {
		errTotal += v
	}
	fmt.Printf("client errors: %d\n", errTotal)
	if errTotal > 0 {
		names := make([]string, 0, len(errs))
		for k := range errs {
			names = append(names, k)
		}
		sort.Slice(names, func(i, j int) bool { return errs[names[i]] > errs[names[j]] })
		for i, name := range names {
			if i >= 8 {
				break
			}
			msg := name
			if len(msg) > 140 {
				msg = msg[:140] + "..."
			}
			fmt.Printf("  %d × %s\n", errs[name], msg)
		}
	}

	if len(totalLat) > 0 {
		sort.Slice(totalLat, func(i, j int) bool { return totalLat[i] < totalLat[j] })
		var sum time.Duration
		for _, d := range totalLat {
			sum += d
		}
		pct := func(p float64) time.Duration {
			idx := int(math.Ceil(p*float64(len(totalLat)))) - 1
			if idx < 0 {
				idx = 0
			}
			if idx >= len(totalLat) {
				idx = len(totalLat) - 1
			}
			return totalLat[idx]
		}
		fmt.Printf("latency: avg=%s p50=%s p95=%s p99=%s max=%s (n=%d)\n",
			(sum / time.Duration(len(totalLat))).Round(time.Millisecond),
			pct(0.50).Round(time.Millisecond),
			pct(0.95).Round(time.Millisecond),
			pct(0.99).Round(time.Millisecond),
			totalLat[len(totalLat)-1].Round(time.Millisecond),
			len(totalLat),
		)
	}
	printEventState(client, *base, *eventID)
}

func loadUsers(path string) ([]string, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	var users []string
	sc := bufio.NewScanner(f)
	for sc.Scan() {
		if v := strings.TrimSpace(sc.Text()); v != "" {
			users = append(users, v)
		}
	}
	return users, sc.Err()
}

func printEventState(client *http.Client, base, eventID string) {
	url := strings.TrimRight(base, "/") + "/api/events/" + eventID
	resp, err := client.Get(url)
	if err != nil {
		fmt.Printf("event state: error: %v\n", err)
		return
	}
	defer resp.Body.Close()
	var ev struct {
		Capacity  int  `json:"capacity"`
		Remaining int  `json:"remaining"`
		SoldOut   bool `json:"soldOut"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&ev); err != nil {
		fmt.Printf("event state: decode error: %v\n", err)
		return
	}
	fmt.Printf("event state: capacity=%d remaining=%d soldOut=%v\n", ev.Capacity, ev.Remaining, ev.SoldOut)
}

// retryableTransportError reports whether a request failure happened at the
// transport layer and is safe to retry with the same Idempotency-Key.
func retryableTransportError(err error) bool {
	if err == nil {
		return false
	}
	s := strings.ToLower(err.Error())
	return strings.Contains(s, "connection reset") ||
		strings.Contains(s, "eof") ||
		strings.Contains(s, "broken pipe")
}

func classifyErr(err error) string {
	if errors.Is(err, context.DeadlineExceeded) {
		return "timeout"
	}
	var netErr net.Error
	if errors.As(err, &netErr) && netErr.Timeout() {
		return "timeout"
	}
	s := err.Error()
	switch {
	case strings.Contains(s, "cannot assign requested address"):
		return "ephemeral_port_exhausted"
	case strings.Contains(s, "connection refused"):
		return "connection_refused"
	case strings.Contains(s, "connection reset"):
		return "connection_reset"
	case strings.Contains(s, "EOF"):
		return "eof"
	case strings.Contains(s, "Client.Timeout"):
		return "timeout"
	default:
		return s
	}
}
