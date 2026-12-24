# Docker commands: Watch Rotation

Project folder: `C:\Users\SyahirKamal\Desktop\STARTERRR\watch-rotation`
Run these in CMD (Command Prompt).

## 1. Network (one time only)

```
docker network create watch-net
```

## 2. n8n

Private (localhost only), on watch-net, data in the `n8n_data` volume.

```
docker run -d --name n8n --network watch-net --restart unless-stopped -p 127.0.0.1:5678:5678 -e GENERIC_TIMEZONE=Asia/Kuala_Lumpur -e TZ=Asia/Kuala_Lumpur -v n8n_data:/home/node/.n8n docker.n8n.io/n8nio/n8n
```

- Editor: http://localhost:5678
- After recreating it, make sure the workflow is **Active**.

## 3. nginx (dashboard + reverse proxy)

Port 8088 (8080 clashes with Oracle XE).

```
docker run -d --name watch-nginx --network watch-net --restart unless-stopped -p 8088:80 -v "C:\Users\SyahirKamal\Desktop\STARTERRR\watch-rotation\dashboard:/usr/share/nginx/html:ro" -v "C:\Users\SyahirKamal\Desktop\STARTERRR\watch-rotation\nginx\default.conf:/etc/nginx/conf.d/default.conf:ro" nginx:stable-alpine
```

- Dashboard: http://localhost:8088 (phone: http://<laptop-IP>:8088)
- After editing `nginx\default.conf`: `docker restart watch-nginx`

## 4. Recreate a container (e.g. to change a port)

```
docker stop <name>
docker rm <name>
```

Then run its `docker run` command above again.

⚠️ NEVER run `docker volume rm n8n_data` (it deletes all workflows and credentials).

## 5. Useful checks

```
docker ps -a
docker volume ls
docker logs watch-nginx
docker logs n8n
netstat -ano | findstr ":8088"
```
