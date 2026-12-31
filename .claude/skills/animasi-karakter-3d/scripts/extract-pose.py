#!/usr/bin/env python3
"""Ekstrak 33 world landmarks 3D dari video MP4/MOV memakai MediaPipe Pose -> pose3d.json.

Instalasi (lokal atau Google Colab):
    pip install mediapipe opencv-python

Pakai:
    python extract-pose.py input.mp4 pose3d.json [--model pose_landmarker_heavy.task]

Lalu konversi ke klip 3D model.fbx:
    node .claude/skills/animasi-karakter-3d/scripts/mocap.mjs pose3d.json --name mocap
"""
import argparse, json, sys, urllib.request
from pathlib import Path

MODEL_URL = (
    "https://storage.googleapis.com/mediapipe-models/pose_landmarker/"
    "pose_landmarker_full/float16/latest/pose_landmarker_full.task"
)


def main():
    ap = argparse.ArgumentParser(description="Extract MediaPipe 33 3D world landmarks from video")
    ap.add_argument("video", help="Path video input (.mp4 / .mov / .webm)")
    ap.add_argument("output", nargs="?", default="pose3d.json", help="Path JSON output")
    ap.add_argument("--model", default="pose_landmarker_full.task", help="Path model .task MediaPipe")
    args = ap.parse_args()

    try:
        import cv2
        import mediapipe as mp
        from mediapipe.tasks import python as mp_python
        from mediapipe.tasks.python import vision
    except ImportError as e:
        print(f"Butuh mediapipe & opencv-python: pip install mediapipe opencv-python ({e})", file=sys.stderr)
        sys.exit(1)

    model_path = Path(args.model)
    if not model_path.exists():
        print(f"Mengunduh model MediaPipe ke {model_path}...")
        urllib.request.urlretrieve(MODEL_URL, model_path)

    cap = cv2.VideoCapture(args.video)
    if not cap.isOpened():
        raise RuntimeError(f"Gagal membuka video: {args.video}")
    fps = cap.get(cv2.CAP_PROP_FPS) or 30.0

    opts = vision.PoseLandmarkerOptions(
        base_options=mp_python.BaseOptions(model_asset_path=str(model_path)),
        running_mode=vision.RunningMode.VIDEO,
        num_poses=1,
    )
    frames = []
    idx = 0
    with vision.PoseLandmarker.create_from_options(opts) as detector:
        while True:
            ok, frame_bgr = cap.read()
            if not ok:
                break
            rgb = cv2.cvtColor(frame_bgr, cv2.COLOR_BGR2RGB)
            mp_img = mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb)
            ts_ms = int(round(idx * 1000.0 / fps))
            res = detector.detect_for_video(mp_img, ts_ms)
            if res.pose_world_landmarks:
                wlm = [
                    {"x": round(p.x, 4), "y": round(p.y, 4), "z": round(p.z, 4), "visibility": round(p.visibility, 3)}
                    for p in res.pose_world_landmarks[0]
                ]
                frames.append({"t": round(idx / fps, 4), "worldLandmarks": wlm})
            idx += 1
    cap.release()

    out = {"fps": round(fps, 2), "source": Path(args.video).name, "loop": False, "frames": frames}
    Path(args.output).write_text(json.dumps(out), encoding="utf-8")
    print(f"Selesai: {len(frames)}/{idx} frame terekam -> {args.output}")


if __name__ == "__main__":
    main()
