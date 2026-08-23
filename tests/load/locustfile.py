import random
import string
from locust import HttpUser, task, between, events
from locust.contrib.fasthttp import FastHttpUser


def random_string(length=8):
    return "".join(random.choices(string.ascii_lowercase + string.digits, k=length))


class SunroomUser(FastHttpUser):
    wait_time = between(0.5, 2)

    def on_start(self):
        self.client_id = f"client-{random_string(6)}"
        self.name = f"User-{random_string(4)}"
        self.board_id = None
        self.room_code = None

    @task(3)
    def get_boards(self):
        with self.client.get("/api/boards", catch_response=True) as resp:
            if resp.status_code == 200:
                resp.success()
            else:
                resp.failure(f"GET /api/boards returned {resp.status_code}")

    @task(5)
    def create_board(self):
        payload = {
            "title": f"Board-{random_string(6)}",
            "clientId": self.client_id,
            "name": self.name,
        }
        with self.client.post(
            "/api/boards",
            json=payload,
            catch_response=True,
            name="POST /api/boards",
        ) as resp:
            if resp.status_code == 201:
                resp.success()
                data = resp.json()
                self.board_id = data.get("id") or data.get("boardId")
                self.room_code = data.get("roomCode")
            else:
                resp.failure(f"POST /api/boards returned {resp.status_code}")

    @task(4)
    def get_board(self):
        if not self.board_id:
            return
        with self.client.get(
            f"/api/boards/{self.board_id}",
            catch_response=True,
            name="GET /api/boards/:id",
        ) as resp:
            if resp.status_code == 200:
                resp.success()
            else:
                resp.failure(f"GET /api/boards/:id returned {resp.status_code}")

    @task(2)
    def join_room(self):
        if not self.room_code:
            return
        with self.client.post(
            "/api/rooms/join",
            json={"roomCode": self.room_code, "clientId": self.client_id, "name": self.name},
            catch_response=True,
            name="POST /api/rooms/join",
        ) as resp:
            if resp.status_code == 200:
                resp.success()
            else:
                resp.failure(f"POST /api/rooms/join returned {resp.status_code}")

    @task(3)
    def get_templates(self):
        with self.client.get("/api/templates", catch_response=True) as resp:
            if resp.status_code == 200:
                resp.success()
            else:
                resp.failure(f"GET /api/templates returned {resp.status_code}")

    @task(6)
    def health_check(self):
        with self.client.get("/api/health", catch_response=True) as resp:
            if resp.status_code == 200:
                resp.success()
            else:
                resp.failure(f"GET /api/health returned {resp.status_code}")

    @task(2)
    def update_board(self):
        if not self.board_id:
            return
        payload = {
            "title": f"Updated-{random_string(6)}",
            "clientId": self.client_id,
        }
        with self.client.patch(
            f"/api/boards/{self.board_id}",
            json=payload,
            catch_response=True,
            name="PATCH /api/boards/:id",
        ) as resp:
            if resp.status_code == 200:
                resp.success()
            else:
                resp.failure(f"PATCH /api/boards/:id returned {resp.status_code}")

    @task(1)
    def touch_board(self):
        if not self.board_id:
            return
        with self.client.post(
            f"/api/boards/{self.board_id}/touch",
            json={"clientId": self.client_id},
            catch_response=True,
            name="POST /api/boards/:id/touch",
        ) as resp:
            if resp.status_code == 200:
                resp.success()
            else:
                resp.failure(f"POST /api/boards/:id/touch returned {resp.status_code}")

    @task(2)
    def get_board_history(self):
        if not self.board_id:
            return
        with self.client.get(
            f"/api/boards/{self.board_id}/history",
            catch_response=True,
            name="GET /api/boards/:id/history",
        ) as resp:
            if resp.status_code == 200:
                resp.success()
            else:
                resp.failure(f"GET /api/boards/:id/history returned {resp.status_code}")


class HeavyUser(FastHttpUser):
    wait_time = between(0.1, 0.5)

    def on_start(self):
        self.client_id = f"heavy-{random_string(6)}"
        self.board_id = None
        self._create_board()

    def _create_board(self):
        try:
            resp = self.client.post(
                "/api/boards",
                json={"title": "Heavy Board", "clientId": self.client_id},
            )
            if resp.status_code == 201:
                self.board_id = resp.json().get("id") or resp.json().get("boardId")
        except Exception:
            pass

    @task(5)
    def rapid_health(self):
        self.client.get("/api/health")

    @task(3)
    def rapid_boards(self):
        self.client.get("/api/boards")

    @task(2)
    def rapid_board_detail(self):
        if self.board_id:
            self.client.get(f"/api/boards/{self.board_id}")
