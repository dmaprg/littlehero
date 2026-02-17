import os
import yaml
import subprocess
import sys
from google import genai
from google.genai import types

# --- 1. DEFINE THE TOOLS ---
# These functions have type hints and docstrings. Gemini reads the docstrings 
# to understand exactly what the tool does and when to use it!

def run_shell_command(command: str) -> str:
    """Executes a bash shell command and returns the output or the error message."""
    print(f"\n  ⚙️ [ACTION] Executing: {command}")
    try:
        result = subprocess.run(command, shell=True, capture_output=True, text=True, timeout=30)
        # If it fails, we return the error to the AI so it can learn and adapt!
        if result.returncode != 0:
            return f"Command Failed. Error: {result.stderr.strip()}"
        return result.stdout.strip() if result.stdout else "(Command succeeded with no output)"
    except Exception as e:
        return f"System Exception: {str(e)}"

def write_file(filepath: str, content: str) -> str:
    """Writes a string of text to a file on disk."""
    print(f"\n  📝 [ACTION] Writing file: {filepath}")
    try:
        with open(filepath, "w") as f:
            f.write(content)
        return f"Success: File written to {filepath}"
    except Exception as e:
        return f"Failed to write file: {str(e)}"

# --- 2. THE AGENT LOGIC ---

def process_tasks(yaml_file):
    # Load tasks from YAML
    try:
        with open(yaml_file, 'r') as file:
            data = yaml.safe_load(file)
            tasks = data.get('tasks', [])
    except Exception as e:
        print(f"❌ Failed to read {yaml_file}: {e}")
        sys.exit(1)

    # Initialize Gemini
    api_key = os.environ.get("GEMINI_API_KEY")
    if not api_key:
        print("❌ GEMINI_API_KEY environment variable is missing.")
        sys.exit(1)
        
    client = genai.Client(api_key=api_key)

    system_instruction = """
    You are an autonomous Senior DevOps Engineer AI. 
    You are given a task. You must use your tools to accomplish it.
    If a tool returns an error, DO NOT GIVE UP. Read the error, understand why it failed, and try an alternative approach.
    When you are 100% sure the task is complete, reply with a final message starting with "TASK_COMPLETE:".
    """

    for index, task in enumerate(tasks, 1):
        print(f"\n================================================")
        print(f"🎯 STARTING TASK {index}: {task}")
        print(f"================================================\n")

        # Create a fresh chat session for each task
        chat = client.chats.create(
            model="gemini-2.0-flash-lite-001",
            config=types.GenerateContentConfig(
                system_instruction=system_instruction,
                temperature=0.2, # Low temp for logical DevOps tasks
                tools=[run_shell_command, write_file]
            )
        )

        # Kick off the task
        response = chat.send_message(task)

        # The ReAct Loop (Reasoning + Acting)
        while True:
            # Did the AI decide to use a tool?
            if response.function_calls:
                function_responses = []
                
                for call in response.function_calls:
                    print(f"🧠 [THINKING] I need to use the '{call.name}' tool...")
                    
                    # Execute the tool locally
                    if call.name == "run_shell_command":
                        result = run_shell_command(call.args["command"])
                    elif call.name == "write_file":
                        result = write_file(call.args["filepath"], call.args["content"])
                    else:
                        result = "Error: Unknown tool."
                        
                    print(f"👁️ [OBSERVATION] {result[:200]}...")
                    
                    # Package the result to send back to the AI
                    function_responses.append(
                        types.Part.from_function_response(
                            name=call.name,
                            response={"result": result}
                        )
                    )
                
                # Send the tool output back to the AI so it can decide what's next
                response = chat.send_message(function_responses)
            
            # If no tools were called, the AI is talking directly to us
            else:
                text = response.text.strip()
                if "TASK_COMPLETE" in text:
                    print(f"\n✅ {text}")
                    break # Move to the next task in the YAML
                else:
                    # If it stopped without finishing, nudge it to continue
                    print(f"🤖 [AGENT UPDATE]: {text}")
                    response = chat.send_message("Please continue working, or output TASK_COMPLETE if finished.")

if __name__ == "__main__":
    process_tasks("tasks.yml")