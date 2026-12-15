package api

import (
	"net/http"

	"github.com/gin-gonic/gin"
	"go.uber.org/zap"

	"ticketbooking/internal/service"
)

// NewRouter builds the Gin engine with all routes and middleware. When a zap
// logger is supplied, request logs, panics and handler errors are logged
// through it with request_id correlation.
func NewRouter(svc *service.Service, loggers ...*zap.Logger) *gin.Engine {
	base := zap.NewNop()
	if len(loggers) > 0 && loggers[0] != nil {
		base = loggers[0]
	}

	r := gin.New()
	r.Use(requestLogger(base))
	r.Use(recoveryMiddleware(base))
	r.Use(corsMiddleware())

	r.GET("/healthz", healthHandler(svc))

	api := r.Group("/api")
	{
		api.GET("/events", listEventsHandler(svc))
		api.GET("/events/:id", getEventHandler(svc))
		api.GET("/users", listUsersHandler(svc))
		api.GET("/users/:id/bookings", listUserBookingsHandler(svc))
		api.GET("/bookings/:id", getBookingHandler(svc))
		api.POST("/bookings", createBookingHandler(svc))
		api.POST("/bookings/:id/payment", payBookingHandler(svc))
	}
	return r
}

// corsMiddleware is permissive for local development (no auth in this app).
func corsMiddleware() gin.HandlerFunc {
	return func(c *gin.Context) {
		c.Header("Access-Control-Allow-Origin", "*")
		c.Header("Access-Control-Allow-Headers", "Content-Type, X-User-Id, Idempotency-Key, X-Request-Id")
		c.Header("Access-Control-Expose-Headers", "X-Request-Id")
		c.Header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
		if c.Request.Method == http.MethodOptions {
			c.AbortWithStatus(http.StatusNoContent)
			return
		}
		c.Next()
	}
}
