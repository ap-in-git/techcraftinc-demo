package api

import (
	"net/http"
	"runtime/debug"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"go.uber.org/zap"

	applogger "ticketbooking/internal/logger"
)

// requestLogger assigns a request id (echoing X-Request-Id when supplied),
// stores a request-scoped zap logger in the request context, and logs one
// structured line per request with status and latency.
func requestLogger(base *zap.Logger) gin.HandlerFunc {
	if base == nil {
		base = zap.NewNop()
	}
	return func(c *gin.Context) {
		start := time.Now()

		reqID := strings.TrimSpace(c.GetHeader("X-Request-Id"))
		if reqID == "" || len(reqID) > 128 {
			reqID = uuid.NewString()
		}
		c.Writer.Header().Set("X-Request-Id", reqID)

		fields := []zap.Field{
			zap.String("request_id", reqID),
			zap.String("method", c.Request.Method),
			zap.String("path", c.Request.URL.Path),
			zap.String("client_ip", c.ClientIP()),
		}
		if route := c.FullPath(); route != "" {
			fields = append(fields, zap.String("route", route))
		}
		if ua := c.GetHeader("User-Agent"); ua != "" {
			fields = append(fields, zap.String("user_agent", ua))
		}
		userID := strings.TrimSpace(c.GetHeader("X-User-Id"))
		idemKey := strings.TrimSpace(c.GetHeader("Idempotency-Key"))

		reqLogger := base.With(fields...)
		c.Request = c.Request.WithContext(applogger.WithLogger(c.Request.Context(), reqLogger))

		c.Next()

		status := c.Writer.Status()
		latency := time.Since(start)
		completion := []zap.Field{
			zap.Int("status", status),
			zap.Int("response_bytes", c.Writer.Size()),
			zap.Duration("latency", latency),
		}
		// User and idempotency fields are attached to the summary line only;
		// the service logs its own user_id/idempotency_key fields on lifecycle
		// events so they don't appear twice in one line.
		if userID != "" {
			completion = append(completion, zap.String("user_id", userID))
		}
		if idemKey != "" {
			completion = append(completion, zap.String("idempotency_key", idemKey))
		}
		switch {
		case status >= 500:
			reqLogger.Error("http request", completion...)
		case status >= 400:
			reqLogger.Warn("http request", completion...)
		default:
			reqLogger.Info("http request", completion...)
		}
	}
}

// recoveryMiddleware converts panics into a logged 500 with the standard error
// envelope instead of crashing the process or printing unstructured output.
func recoveryMiddleware(base *zap.Logger) gin.HandlerFunc {
	if base == nil {
		base = zap.NewNop()
	}
	return gin.CustomRecovery(func(c *gin.Context, recovered any) {
		lg := applogger.FromContext(c.Request.Context(), base)
		lg.Error("panic recovered",
			zap.Any("panic", recovered),
			zap.ByteString("stack", debug.Stack()),
		)
		writeError(c, http.StatusInternalServerError, "INTERNAL_ERROR", "Unexpected server error.")
		c.Abort()
	})
}
