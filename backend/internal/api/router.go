package api

import (
	"net/http"

	"github.com/gin-gonic/gin"

	"ticketbooking/internal/service"
)

// NewRouter builds the Gin engine with all routes and middleware.
func NewRouter(svc *service.Service) *gin.Engine {
	r := gin.New()
	r.Use(gin.Recovery())
	if gin.Mode() != gin.TestMode {
		r.Use(gin.Logger())
	}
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
	}
	return r
}

// corsMiddleware is permissive for local development (no auth in this app).
func corsMiddleware() gin.HandlerFunc {
	return func(c *gin.Context) {
		c.Header("Access-Control-Allow-Origin", "*")
		c.Header("Access-Control-Allow-Headers", "Content-Type, X-User-Id, Idempotency-Key")
		c.Header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
		if c.Request.Method == http.MethodOptions {
			c.AbortWithStatus(http.StatusNoContent)
			return
		}
		c.Next()
	}
}
